import { createAdminClient } from '@/lib/supabase/admin'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { isUserPremiumServer } from '@/lib/plan'
import { getAppSetting } from '@/lib/settings'
import { resolveChatModel } from '@/lib/chat/provider'
import { buildSystemPrompt, type ChatPetContext } from '@/lib/chat/context'
import { buildChatTools } from '@/lib/chat/tools'
import { todayKST, parseSettingInt } from '@/lib/utils'
import { recordAiEvent } from '@/lib/ai/telemetry'
import { retrieveGrounding, groundingText } from '@/lib/chat/grounding'
import { streamText, convertToModelMessages, stepCountIs, type UIMessage } from 'ai'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const maxDuration = 30

// 남용 방지: 등급 무관 시간당 상한 + 무료 사용자 하루 상한(app_settings.free_chat_daily 로 조정).
const HOURLY_CAP = 60
const DEFAULT_FREE_CHAT_DAILY = 20

type ServerSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

/** 오늘(KST) 무료 대화 사용량. 프리미엄이면 limit=null(무제한). 조회 실패는 used=0 (fail-open) */
async function freeChatQuota(supabase: ServerSupabase, userId: string): Promise<{ limit: number | null; used: number }> {
  const premium = await isUserPremiumServer(supabase, userId)
  if (premium) return { limit: null, used: 0 }
  const parsed = parseSettingInt(await getAppSetting(supabase, 'free_chat_daily'))
  const limit = parsed != null && parsed >= 0 ? parsed : DEFAULT_FREE_CHAT_DAILY
  const dayStart = `${todayKST()}T00:00:00+09:00`
  const { count } = await supabase
    .from('ai_usage').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('kind', 'chat').gte('created_at', dayStart)
  return { limit, used: count ?? 0 }
}

/** 채팅 화면 '오늘 무료 대화 N회 남음' 표시용 (한도에 막히기 전에 미리 알림) */
export async function GET() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const q = await freeChatQuota(supabase, user.id)
  return NextResponse.json({
    limit: q.limit,
    used: q.used,
    remaining: q.limit == null ? null : Math.max(0, q.limit - q.used),
  })
}

export async function POST(req: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  // ── 사용량 제한 (ai_usage kind='chat') ──────────────────────────────
  // 카운트 조회 실패는 fail-open: 챗은 호출당 부담이 작아, 사용량 테이블 문제로 대화 자체가
  // 막히는 것보다 통과시키는 편이 낫다(OCR 의 유료 fail-closed 와 반대 방침).
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count: hourCount } = await supabase
    .from('ai_usage').select('id', { count: 'exact', head: true })
    .eq('user_id', user.id).eq('kind', 'chat').gte('created_at', hourAgo)
  if ((hourCount ?? 0) >= HOURLY_CAP) {
    return NextResponse.json({ error: 'rate_limited', message: '요청이 많아요. 잠시 후 다시 시도해 주세요.' }, { status: 429 })
  }

  const quota = await freeChatQuota(supabase, user.id)
  if (quota.limit != null && quota.used >= quota.limit) {
    return NextResponse.json(
      { error: 'free_limit_reached', message: `오늘 무료 AI 대화(${quota.limit}회)를 모두 썼어요. 프리미엄이면 무제한이에요.`, upsell: 'premium' },
      { status: 429 },
    )
  }

  const resolved = await resolveChatModel(supabase)
  if (!resolved) {
    return NextResponse.json({ error: 'not_configured', message: 'AI 챗봇이 아직 설정되지 않았어요.' }, { status: 503 })
  }
  const { model, provider, modelName } = resolved

  let messages: UIMessage[]
  let threadId: string | undefined
  try {
    const body = await req.json()
    messages = body?.messages
    // 클라이언트가 대화 스레드 id 를 함께 보낸다(대화 저장용). 없으면 저장은 건너뛴다.
    threadId = typeof body?.threadId === 'string' ? body.threadId : (typeof body?.id === 'string' ? body.id : undefined)
  } catch {
    return NextResponse.json({ error: 'invalid body' }, { status: 400 })
  }
  if (!Array.isArray(messages)) return NextResponse.json({ error: 'messages required' }, { status: 400 })

  // 컨텍스트: 사용자의 반려동물 요약(멤버십 RLS 로 본인 아이만 조회됨). id 는 도구(기록 생성)에 필요.
  const { data: pets } = await supabase.from('pets').select('id, name, species, birth_year, birth_month')
  const petRows = (pets ?? []) as Array<{ id: string; name: string } & ChatPetContext>

  // 마지막 사용자 메시지 — RAG 근거 검색 + 대화 저장에 쓴다.
  const lastMsg = messages[messages.length - 1]
  const userText = lastMsg?.role === 'user' ? uiMessageText(lastMsg) : ''

  // RAG 근거 주입(3단계): 질문과 관련된 앱 가이드 구절을 시스템 프롬프트에 덧붙여 답을 앱 정보에 정렬한다.
  const system = buildSystemPrompt(petRows as ChatPetContext[]) + groundingText(retrieveGrounding(userText))
  const tools = buildChatTools(supabase, petRows.map(p => ({ id: p.id, name: p.name })))

  // 사용량 1건 기록(best-effort — 테이블 없거나 실패해도 대화는 진행)
  // 답을 못 받은 대화까지 무료 횟수에서 빠지지 않도록 id 를 받아 두고, 스트림 오류 때 되돌린다.
  const usageRow = supabase.from('ai_usage').insert({ user_id: user.id, kind: 'chat' }).select('id').single()
    .then(({ data, error }) => {
      if (error) console.error('[chat] usage insert failed', error)
      return data?.id as string | undefined
    })

  // ── 대화 저장(2단계) — 모두 best-effort. 테이블 미적용/실패해도 스트리밍은 정상 진행 ──
  if (threadId) {
    try {
      // 첫 사용자 메시지면 스레드 제목을 만든다(그 메시지 앞부분).
      const isFirstTurn = messages.filter(m => m.role === 'user').length === 1
      await supabase.from('chat_threads').upsert(
        {
          id: threadId,
          user_id: user.id,
          updated_at: new Date().toISOString(),
          ...(isFirstTurn && userText ? { title: userText.slice(0, 40) } : {}),
        },
        { onConflict: 'id' },
      )
      if (userText) {
        await supabase.from('chat_messages').insert({ thread_id: threadId, user_id: user.id, role: 'user', content: userText })
      }
    } catch (e) {
      console.error('[chat] persist user failed', e)
    }
  }

  // 텔레메트리: 요청 상관 ID + 호출 시작 시각(지연 측정용). 계측은 모두 best-effort.
  const requestId = crypto.randomUUID()
  const startedAt = Date.now()

  const modelMessages = await convertToModelMessages(messages)
  const result = streamText({
    model,
    system,
    messages: modelMessages,
    temperature: 0.4,
    tools,
    // 도구 호출 후 그 결과로 최종 답변까지 이어가도록 여러 스텝 허용(무한루프 방지 상한).
    stopWhen: stepCountIs(5),
    // 응답 완료 시: 토큰/지연/비용 텔레메트리 기록 + 어시스턴트 메시지 저장(모두 best-effort)
    onFinish: async ({ text, usage }) => {
      await recordAiEvent(supabase, {
        feature: 'chat', provider, model: modelName, userId: user.id,
        usage, startedAt, success: true, requestId,
      })
      if (!threadId || !text) return
      try {
        await supabase.from('chat_messages').insert({ thread_id: threadId, user_id: user.id, role: 'assistant', content: text })
        await supabase.from('chat_threads').update({ updated_at: new Date().toISOString() }).eq('id', threadId)
      } catch (e) {
        console.error('[chat] persist assistant failed', e)
      }
    },
    // 스트리밍 중 오류: 실패 이벤트로 남겨 성공률·장애를 관측 가능하게 한다.
    onError: ({ error }) => {
      void recordAiEvent(supabase, {
        feature: 'chat', provider, model: modelName, userId: user.id,
        startedAt, success: false,
        errorCode: error instanceof Error ? error.message.slice(0, 200) : 'stream_error',
        requestId,
      })
      // 사용량 되돌리기: 사용자 역할엔 삭제 권한이 없어(스스로 한도 초기화 방지) service role 로 지움.
      void usageRow.then(async id => {
        if (!id) return
        try {
          await createAdminClient().from('ai_usage').delete().eq('id', id)
        } catch (e) {
          console.error('[chat] usage refund failed', e)
        }
      })
    },
  })
  return result.toUIMessageStreamResponse()
}

/** UIMessage 의 텍스트 파트만 이어붙인다. */
function uiMessageText(m: UIMessage): string {
  const parts = (m.parts ?? []) as Array<{ type: string; text?: string }>
  return parts.filter(p => p.type === 'text').map(p => p.text ?? '').join('')
}
