import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { aggregateAiEvents, type AiEventRow } from '@/lib/ai/stats'
import { computeCohortRetention, computeOnboardingFunnel, type KpiActivity } from '@/lib/kpi'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 관리자 전용 수익화 통계 (제휴 클릭·결제·구독). service_role로 집계하되 관리자만 접근. */
export async function GET() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  let admin
  try {
    admin = createAdminClient()
  } catch {
    return NextResponse.json({ error: 'service_role_not_configured' }, { status: 500 })
  }

  // 관리자 검증
  const { data: adminRow } = await admin.from('admin_users').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!adminRow) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const nowIso = new Date().toISOString()
  const since7 = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  // 쿼리 오류를 삼키면 일시적 장애가 실제 '0 매출·0 사용자'처럼 표시되어 지표를 오독한다.
  // 오류는 throw 해 아래 try/catch 에서 500 으로 표면화한다(가짜 0 대신 명시적 실패).
  const countOf = async (table: string, build?: (q: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    let q = admin.from(table).select('*', { count: 'exact', head: true })
    if (build) q = build(q)
    const { count, error } = await q
    if (error) throw error
    return count ?? 0
  }

  try {
  // 제휴 클릭
  const affiliateTotal = await countOf('affiliate_clicks')
  const affiliate7d = await countOf('affiliate_clicks', q => q.gte('created_at', since7))

  // 구독 상태별
  const subsActive = await countOf('subscriptions', q => q.eq('status', 'active'))
  const subsCanceled = await countOf('subscriptions', q => q.eq('status', 'canceled'))
  const subsPastDue = await countOf('subscriptions', q => q.eq('status', 'past_due'))

  // 결제: 건수 + 누적 매출 — 실제 성공 결제(status='DONE')만 집계한다.
  // (중단·실패 건까지 더하면 매출이 부풀려진다.)
  const { data: pays, error: paysErr } = await admin.from('payments').select('amount').eq('status', 'DONE').limit(10000)
  if (paysErr) throw paysErr
  const paymentsCount = pays?.length ?? 0
  const revenue = (pays ?? []).reduce((s, p) => s + (p.amount as number), 0)

  // ── 투자자용 핵심 지표 ──────────────────────────────────────
  // 사용자 규모·성장
  const totalUsers = await countOf('profiles')
  const newUsers7d = await countOf('profiles', q => q.gte('created_at', since7))
  const newUsers30d = await countOf('profiles', q => q.gte('created_at', since30))
  // 유효 프리미엄(만료 전): plan='premium' & (무기한 or 만료일 미래)
  const premiumUsers = await countOf('profiles', q =>
    q.eq('plan', 'premium').or(`premium_until.is.null,premium_until.gt.${nowIso}`))
  // 전환율(%) = 유효 프리미엄 / 전체
  const conversionRate = totalUsers > 0 ? Math.round((premiumUsers / totalUsers) * 1000) / 10 : 0
  // 최근 30일 매출 + 결제 사용자 수 → 월 ARPU/ARPPU
  const { data: pays30, error: pays30Err } = await admin.from('payments').select('amount, user_id').eq('status', 'DONE').gte('created_at', since30).limit(10000)
  if (pays30Err) throw pays30Err
  const revenue30d = (pays30 ?? []).reduce((s, p) => s + (p.amount as number), 0)
  const payingUsers30d = new Set((pays30 ?? []).map(p => p.user_id as string)).size
  const arppu = payingUsers30d > 0 ? Math.round(revenue30d / payingUsers30d) : 0 // 결제자 1인당
  const arpu = totalUsers > 0 ? Math.round(revenue30d / totalUsers) : 0          // 전체 1인당
  // 해지율(%) = 누적 해지 / (활성 + 해지) — 간이 추정
  const churnRate = (subsActive + subsCanceled) > 0
    ? Math.round((subsCanceled / (subsActive + subsCanceled)) * 1000) / 10 : 0

  // ── 리텐션 지표 ────────────────────────────────────────────
  // 기록 생성(records.created_at)을 "활동" 신호로 사용, 반려동물 소유자 기준 활성 사용자 집계.
  // 최신순으로 가져오므로 limit에 걸려도 1·7일 지표는 정확하고, 30일은 과소집계될 수 있다(시드 규모에선 무관).
  const since1 = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data: recentRecs, error: recsErr } = await admin
    .from('records')
    .select('created_at, pet:pets(user_id)')
    .gte('created_at', since30)
    .order('created_at', { ascending: false })
    .limit(10000)
  if (recsErr) throw recsErr
  type ActRow = { created_at: string; pet: { user_id: string } | null }
  const acts = (recentRecs ?? []) as unknown as ActRow[]
  const activeSince = (iso: string) => {
    const s = new Set<string>()
    for (const a of acts) if (a.created_at >= iso && a.pet?.user_id) s.add(a.pet.user_id)
    return s.size
  }
  const activeUsers1d = activeSince(since1)
  const activeUsers7d = activeSince(since7)
  const activeUsers30d = activeSince(since30)
  const records7d = acts.filter(a => a.created_at >= since7).length
  // 끈적임(stickiness) = DAU/MAU, 7일 기록 지속률 = 7일 활성/전체, 활성자 1인당 기록 수
  const stickiness = activeUsers30d > 0 ? Math.round((activeUsers1d / activeUsers30d) * 1000) / 10 : 0
  const recordingRate7d = totalUsers > 0 ? Math.round((activeUsers7d / totalUsers) * 1000) / 10 : 0
  const recordsPerActive7d = activeUsers7d > 0 ? Math.round((records7d / activeUsers7d) * 10) / 10 : 0

  // ── 온보딩 퍼널 + 가입 주차 코호트 잔존 ─────────────────────────
  // 최근 6주 가입자와 그 기간의 기록 전체를 페이지 단위로 받아 순수 로직(src/lib/kpi.ts)에서 계산한다.
  // 위 리텐션 지표의 limit(최신 1만 건)과 달리 코호트 판정은 오래된 기록이 빠지면 잔존이 과소집계되므로
  // range 로 끝까지 읽는다(상한 PAGE_MAX 페이지 - 시드/초기 규모에선 충분, 넘으면 cohortTruncated 로 표시).
  const COHORT_WEEKS = 6
  const cohortSince = new Date(Date.now() - COHORT_WEEKS * 7 * 24 * 60 * 60 * 1000).toISOString()
  const PAGE = 1000, PAGE_MAX = 50
  let cohortTruncated = false
  const readAll = async <T,>(build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>) => {
    const out: T[] = []
    for (let i = 0; i < PAGE_MAX; i++) {
      const { data, error } = await build(i * PAGE, (i + 1) * PAGE - 1)
      if (error) throw error
      const rows = (data ?? []) as T[]
      out.push(...rows)
      if (rows.length < PAGE) return out
    }
    cohortTruncated = true
    return out
  }
  const cohortUsers = await readAll<{ id: string; created_at: string }>((f, t) =>
    admin.from('profiles').select('id, created_at').gte('created_at', cohortSince).order('created_at').order('id').range(f, t))
  const cohortIds = cohortUsers.map(u => u.id)
  const petHolders = new Set<string>()
  // in() 필터 URL 길이를 피하려 200명씩 나눠 조회
  for (let i = 0; i < cohortIds.length; i += 200) {
    const ids = cohortIds.slice(i, i + 200)
    const [own, mem] = await Promise.all([
      admin.from('pets').select('user_id').in('user_id', ids),
      admin.from('pet_members').select('user_id').in('user_id', ids),
    ])
    if (own.error) throw own.error
    if (mem.error) throw mem.error
    for (const r of [...(own.data ?? []), ...(mem.data ?? [])]) petHolders.add(r.user_id as string)
  }
  const cohortRecs = await readAll<{ created_at: string; pet: { user_id: string } | null }>((f, t) =>
    admin.from('records').select('created_at, pet:pets(user_id)').gte('created_at', cohortSince)
      .order('created_at').order('id').range(f, t))
  const cohortActs: KpiActivity[] = cohortRecs.flatMap(r =>
    r.pet?.user_id ? [{ user_id: r.pet.user_id, created_at: r.created_at }] : [])
  const nowMs = Date.now()
  const onboarding = computeOnboardingFunnel(cohortUsers, petHolders, cohortActs, nowMs, 30)
  const cohorts = computeCohortRetention(cohortUsers, cohortActs, nowMs, COHORT_WEEKS, 4)

  // 제휴 인기 상품 Top
  const { data: clicks, error: clicksErr } = await admin.from('affiliate_clicks').select('product_id').limit(10000)
  if (clicksErr) throw clicksErr
  const byProduct = new Map<string, number>()
  for (const c of clicks ?? []) {
    const id = c.product_id as string
    byProduct.set(id, (byProduct.get(id) ?? 0) + 1)
  }
  const topProducts = Array.from(byProduct.entries())
    .sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([product_id, count]) => ({ product_id, count }))

  // ── AI 옵저버빌리티/비용 (최근 30일 ai_events 집계) ───────────────────────
  // 토큰·비용·지연·성공률을 provider/model/feature 로 분해해 'AI가 얼마나·어떻게·얼마에 돌고 있나'를 본다.
  const { data: aiRows, error: aiErr } = await admin
    .from('ai_events')
    .select('provider, model, feature, success, cost_usd, total_tokens, latency_ms, created_at')
    .gte('created_at', since30)
    .order('created_at', { ascending: false })
    .limit(20000)
  if (aiErr) throw aiErr
  type AiRow = AiEventRow & { created_at: string }
  const aiAll = (aiRows ?? []) as AiRow[]
  const ai = {
    ...aggregateAiEvents(aiAll),
    windowDays: 30,
    calls7d: aiAll.filter(r => r.created_at >= since7).length,
    calls1d: aiAll.filter(r => r.created_at >= new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).length,
  }

  return NextResponse.json({
    affiliateTotal, affiliate7d,
    subsActive, subsCanceled, subsPastDue,
    paymentsCount, revenue, topProducts,
    // 투자자용 지표
    totalUsers, newUsers7d, newUsers30d,
    premiumUsers, conversionRate,
    revenue30d, payingUsers30d, arppu, arpu, churnRate,
    // 리텐션 지표
    activeUsers1d, activeUsers7d, activeUsers30d,
    stickiness, recordingRate7d, recordsPerActive7d,
    // 온보딩 퍼널(최근 30일 가입) + 가입 주차 코호트 0~4주차 잔존
    onboarding, cohorts, cohortTruncated,
    // AI 옵저버빌리티/비용 (30일)
    ai,
  })
  } catch (err) {
    // 집계 중 어떤 쿼리라도 실패하면 가짜 0 대신 명시적 오류로 알린다.
    console.error('[admin/stats] aggregation failed', err)
    return NextResponse.json({ error: 'stats_query_failed' }, { status: 500 })
  }
}
