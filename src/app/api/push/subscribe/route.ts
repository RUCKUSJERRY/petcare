import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'

/** 현재 사용자의 푸시 구독 저장 (upsert). */
export async function POST(req: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  let sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
  try {
    sub = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid body' }, { status: 400 })
  }
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
    return NextResponse.json({ error: 'invalid subscription' }, { status: 400 })
  }
  // endpoint 형식 검증 — 잘못된 문자열이 저장되면 추후 푸시 발송 시 자원만 낭비된다.
  try {
    const u = new URL(sub.endpoint)
    if (u.protocol !== 'https:') throw new Error('not https')
  } catch {
    return NextResponse.json({ error: 'invalid endpoint' }, { status: 400 })
  }

  // 같은 브라우저(endpoint)가 다른 사용자 이름으로 남아 있으면 RLS 때문에 upsert 가 실패하고,
  // 이전 사용자의 알림이 이 기기로 계속 온다. 구독 키를 가진 브라우저가 곧 기기 소유자이므로
  // 다른 사용자의 같은 endpoint 행을 먼저 지운다(service role, 로그아웃 때 해제를 못 한 경우 대비).
  try {
    const admin = createAdminClient()
    await admin.from('push_subscriptions').delete().eq('endpoint', sub.endpoint).neq('user_id', user.id)
  } catch {
    // admin 키 미설정 등: 아래 upsert 결과로 판단
  }

  const { error } = await supabase
    .from('push_subscriptions')
    .upsert(
      {
        user_id: user.id,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        user_agent: req.headers.get('user-agent') ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/** 구독 해제 (endpoint 기준). */
export async function DELETE(req: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  let endpoint: string | undefined
  try {
    endpoint = (await req.json())?.endpoint
  } catch {
    return NextResponse.json({ error: 'invalid body' }, { status: 400 })
  }
  if (!endpoint) return NextResponse.json({ error: 'endpoint required' }, { status: 400 })

  // 삭제 실패를 ok로 숨기면 클라이언트는 해제됐다고 믿지만 row가 남아 추후 푸시 자원을 낭비한다.
  const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint).eq('user_id', user.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
