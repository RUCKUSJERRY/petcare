import { tool } from 'ai'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { RecordCategory } from '@/types'
import { RECORD_CATEGORIES, DAILY_LOG_SET } from '@/lib/records'
import { logManualWalk, recurrenceFor } from '@/lib/careActions'
import { todayKST } from '@/lib/utils'
import { summarizeWalks, type WalkLike } from '@/lib/walkStats'
import { aggregateCostStats, type CostRecord } from '@/lib/costStats'
import { computeUpcoming, type ScheduleRow } from '@/lib/schedule'
import { formatWalkSummary, formatCostStats, formatUpcoming, formatRecentRecords, type RecentRecordRow } from './readTools'

export type ChatToolPet = { id: string; name: string }

/**
 * 챗봇이 실제 앱 기능을 실행하는 도구(액션) 모음. (3단계)
 * 사용자의 supabase 세션으로 동작하므로 RLS 로 본인 데이터만 쓴다.
 * 도구가 실제로 실행돼 결과를 받은 뒤에만 모델이 "기록했다"고 답하도록 시스템 프롬프트로 강제한다.
 */
export function buildChatTools(supabase: SupabaseClient, pets: ChatToolPet[]) {
  const resolvePet = (petName?: string): { pet: ChatToolPet } | { error: string } => {
    if (pets.length === 0) return { error: '등록된 반려동물이 없어요. 먼저 아이를 등록해 주세요.' }
    if (!petName) {
      if (pets.length === 1) return { pet: pets[0] }
      return { error: `어느 아이의 기록인지 알려주세요: ${pets.map(p => p.name).join(', ')}` }
    }
    const q = petName.trim().toLowerCase()
    const found =
      pets.find(p => p.name.toLowerCase() === q) ||
      pets.find(p => p.name.toLowerCase().includes(q))
    if (found) return { pet: found }
    if (pets.length === 1) return { pet: pets[0] }
    return { error: `'${petName}' 아이를 찾지 못했어요. (등록된 아이: ${pets.map(p => p.name).join(', ')})` }
  }

  const CATSET = new Set<string>(RECORD_CATEGORIES as unknown as string[])

  return {
    addRecord: tool({
      description:
        '반려동물의 생활·케어 기록을 실제로 저장한다(식사·간식·물·배변·투약·양치·목욕·미용·발톱·귀청소·진료·접종·구충·건강검진 등). ' +
        '사용자가 기록을 요청하면 반드시 이 도구를 호출해 저장하고, 성공 결과를 받은 뒤에만 저장 완료를 안내한다.',
      inputSchema: z.object({
        petName: z.string().optional().describe('반려동물 이름. 아이가 한 마리뿐이면 생략 가능'),
        category: z.string().describe('기록 종류. 예: 식사, 물, 배변, 간식, 투약, 양치, 진료'),
        date: z.string().optional().describe('시행일 YYYY-MM-DD. 생략하면 오늘'),
        time: z.string().optional().describe('시각 HH:MM(24시간). 생략 가능'),
        memo: z.string().optional().describe('메모/상세(급여량·특이사항 등)'),
      }),
      execute: async ({ petName, category, date, time, memo }) => {
        const r = resolvePet(petName)
        if ('error' in r) return { ok: false, message: r.error }
        const cat: string = CATSET.has(category)
          ? category
          : /사료|밥|먹이/.test(category) ? '식사' : '기타'
        const eventOn = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date! : todayKST()
        let eventAt: string | null = null
        // 시각은 형식뿐 아니라 범위(시 0~23, 분 0~59)까지 확인한다. "29:75" 같은 값이 형식만 통과해
        // 잘못된 타임스탬프(...T29:75:00...)로 저장되면 insert 실패·쓰레기 값이 될 수 있어서다.
        const hm = time?.match(/^(\d{1,2}):(\d{2})$/)
        const hh = hm ? Number(hm[1]) : NaN
        const mm = hm ? Number(hm[2]) : NaN
        // 유효한 시각(HH:MM)이면 정규화(예: 9:5 형식은 애초에 매칭 안 됨, 09:05 만 허용)해 보관.
        const appliedTime = hm && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59
          ? `${String(hh).padStart(2, '0')}:${hm[2]}`
          : null
        if (appliedTime) {
          eventAt = `${eventOn}T${appliedTime}:00+09:00`
        } else if (DAILY_LOG_SET.has(cat as RecordCategory)) {
          eventAt = eventOn === todayKST() ? new Date().toISOString() : `${eventOn}T09:00:00+09:00`
        }
        // 일정 카테고리(목욕/미용/접종 등)면 반복 일정을 이어받는다 (채팅 기록이 반복 일정을 지우던 문제)
        const carry = await recurrenceFor(supabase, r.pet.id, cat, cat, eventOn)
        const { error } = await supabase.from('records').insert({
          pet_id: r.pet.id,
          category: cat,
          title: cat,
          event_on: eventOn,
          event_at: eventAt,
          memo: memo ?? null,
          ...carry,
        })
        if (error) return { ok: false, message: '저장에 실패했어요. 잠시 후 다시 시도해 주세요.' }
        // time 은 실제 반영된 값만 돌려준다 — 잘못된 입력("29:75")을 확인 메시지에 그대로 되풀이하지 않도록.
        return { ok: true, petName: r.pet.name, category: cat, date: eventOn, time: appliedTime, memo: memo ?? null }
      },
    }),

    logWalk: tool({
      description: '반려동물의 산책을 오늘 다녀온 것으로 기록한다(GPS 없이 기록만). 사용자가 산책 기록을 요청할 때 호출.',
      inputSchema: z.object({
        petName: z.string().optional().describe('반려동물 이름. 아이가 한 마리뿐이면 생략 가능'),
      }),
      execute: async ({ petName }) => {
        const r = resolvePet(petName)
        if ('error' in r) return { ok: false, message: r.error }
        const { error } = await logManualWalk(supabase, r.pet.id)
        if (error) return { ok: false, message: '산책 기록에 실패했어요.' }
        return { ok: true, petName: r.pet.name }
      },
    }),

    // ── 읽기 툴(3단계) — 사용자의 실제 기록/통계에 근거해 답하기 위함 ──
    // 모두 사용자 세션으로 조회하므로 RLS 로 본인 데이터만 읽는다. 집계는 테스트된 공용 lib 를,
    // 표시는 순수 포매터(readTools)를 재사용한다. 결과 text 를 모델이 그대로 근거로 답한다.

    getWalkSummary: tool({
      description: '반려동물의 산책 요약(이번 주/이번 달/전체 횟수·거리)을 조회한다. "이번 주 산책 몇 번", "얼마나 걸었어" 등에 호출.',
      inputSchema: z.object({ petName: z.string().optional().describe('반려동물 이름. 한 마리뿐이면 생략 가능') }),
      execute: async ({ petName }) => {
        const r = resolvePet(petName)
        if ('error' in r) return { ok: false, message: r.error }
        const { data, error } = await supabase
          .from('walks').select('started_at, distance_m, duration_s').eq('pet_id', r.pet.id)
        if (error) return { ok: false, message: '산책 기록을 불러오지 못했어요.' }
        return { ok: true, text: formatWalkSummary(r.pet.name, summarizeWalks((data ?? []) as WalkLike[])) }
      },
    }),

    getCostSummary: tool({
      description: '반려동물의 연간 비용 요약(총액·지출 큰 항목)을 조회한다. "지난달/올해 병원비 얼마", "비용 얼마 썼어" 등에 호출.',
      inputSchema: z.object({
        petName: z.string().optional().describe('반려동물 이름. 한 마리뿐이면 생략 가능'),
        year: z.number().optional().describe('연도(YYYY). 생략하면 올해'),
      }),
      execute: async ({ petName, year }) => {
        const r = resolvePet(petName)
        if ('error' in r) return { ok: false, message: r.error }
        const today = todayKST()
        const yr = Number.isInteger(year) ? (year as number) : Number(today.slice(0, 4))
        const { data, error } = await supabase
          .from('records').select('category, event_on, cost').eq('pet_id', r.pet.id).not('cost', 'is', null)
        if (error) return { ok: false, message: '비용 기록을 불러오지 못했어요.' }
        return { ok: true, text: formatCostStats(r.pet.name, aggregateCostStats((data ?? []) as CostRecord[], yr, today)) }
      },
    }),

    getUpcomingCare: tool({
      description: '반려동물의 다가오는 건강 관리 일정(접종·구충·심장사상충·건강검진 등)을 조회한다. "다음 접종 언제", "예정된 거 뭐 있어" 등에 호출.',
      inputSchema: z.object({ petName: z.string().optional().describe('반려동물 이름. 한 마리뿐이면 생략 가능') }),
      execute: async ({ petName }) => {
        const r = resolvePet(petName)
        if ('error' in r) return { ok: false, message: r.error }
        // 전체 기록 조회는 1000행에서 잘려, 매일 기록하는 사용자는 오래된 접종 라인이 빠져 홈과 답이 달랐음.
        // 홈/일정 화면과 같은 pet_upcoming_rows(라인별 최신 + 후속 예정)로 계산
        const { data, error } = await supabase.rpc('pet_upcoming_rows', { p_pet_ids: [r.pet.id] })
        if (error) return { ok: false, message: '일정을 불러오지 못했어요.' }
        const rows = ((data ?? []) as (ScheduleRow & { created_at: string })[])
          .sort((a, b) => b.event_on.localeCompare(a.event_on) || b.created_at.localeCompare(a.created_at))
        return { ok: true, text: formatUpcoming(r.pet.name, computeUpcoming(rows), todayKST()) }
      },
    }),

    getRecentRecords: tool({
      description: '반려동물의 최근 기록을 조회한다. "최근에 뭐 했어", "마지막 미용 언제" 등에 호출.',
      inputSchema: z.object({
        petName: z.string().optional().describe('반려동물 이름. 한 마리뿐이면 생략 가능'),
        category: z.string().optional().describe('특정 종류만(예: 식사, 미용, 진료). 생략하면 전체'),
        limit: z.number().optional().describe('개수(기본 7, 최대 20)'),
      }),
      execute: async ({ petName, category, limit }) => {
        const r = resolvePet(petName)
        if ('error' in r) return { ok: false, message: r.error }
        const n = Number.isInteger(limit) ? Math.min(Math.max(limit as number, 1), 20) : 7
        let q = supabase
          .from('records').select('category, event_on, title, memo').eq('pet_id', r.pet.id)
        if (category && CATSET.has(category)) q = q.eq('category', category)
        const { data, error } = await q
          .order('event_on', { ascending: false }).order('created_at', { ascending: false }).limit(n)
        if (error) return { ok: false, message: '기록을 불러오지 못했어요.' }
        return { ok: true, text: formatRecentRecords(r.pet.name, (data ?? []) as RecentRecordRow[]) }
      },
    }),
  }
}
