'use client'

import { createClient } from '@/lib/supabase/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { todayKST } from '@/lib/utils'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import type { WeightLog } from '@/types'

export function WeightSection({ petId, defaultOpen = false }: { petId: string; defaultOpen?: boolean }) {
  const t = useTranslations('weight')
  const tc = useTranslations('common')
  const supabase = createClient()
  const qc = useQueryClient()
  const [adding, setAdding] = useState(defaultOpen)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [form, setForm] = useState({
    weight_kg: '',
    measured_on: todayKST(),
  })

  const [editingGoal, setEditingGoal] = useState(false)
  const [goalInput, setGoalInput] = useState('')
  const [goalSaving, setGoalSaving] = useState(false)

  const { data: logs = [] } = useQuery({
    queryKey: ['weight_logs', petId],
    queryFn: async () => {
      const { data } = await supabase
        .from('weight_logs')
        .select('*')
        .eq('pet_id', petId)
        .order('measured_on', { ascending: true })
        // 같은 날 여러 번 잰 경우의 정렬을 확정한다 — 마지막 원소(=최신)가 프로필 대표 몸무게
        // 동기화(syncProfileWeight: measured_on desc, created_at desc)와 같은 값이 되도록.
        .order('created_at', { ascending: true })
      return (data ?? []) as WeightLog[]
    },
  })

  // 목표 체중 (pets.target_weight_kg)
  const { data: targetWeight = null } = useQuery({
    queryKey: ['pet_target', petId],
    queryFn: async () => {
      const { data } = await supabase
        .from('pets')
        .select('target_weight_kg')
        .eq('id', petId)
        .single()
      return (data?.target_weight_kg ?? null) as number | null
    },
  })

  const saveGoal = async (value: number | null) => {
    setGoalSaving(true); setError(null)
    const { error: updErr } = await supabase.from('pets').update({ target_weight_kg: value }).eq('id', petId)
    setGoalSaving(false)
    if (updErr) { setError(t('errGoalFailed')); return }
    setEditingGoal(false)
    qc.invalidateQueries({ queryKey: ['pet_target', petId] })
    qc.invalidateQueries({ queryKey: ['my-pets'] })
  }

  // 체중 로그가 바뀌면 프로필 대표 몸무게(pets.weight_kg)를 '가장 최근 측정값'과 맞춘다.
  // 몸무게 추적 탭에만 기록하면 프로필 카드·아이 목록의 몸무게가 옛값으로 남아 두 값이
  // 조용히 어긋나던 문제를 없앤다. (지난 날짜를 backfill 해도 최신 측정값 기준으로 유지)
  const syncProfileWeight = async () => {
    const { data: latest } = await supabase
      .from('weight_logs')
      .select('weight_kg')
      .eq('pet_id', petId)
      .order('measured_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    // 남은 기록이 없으면 손대지 않는다 (등록 때 넣은 몸무게만 있던 아이는 기록이 없을 수 있어,
    // 비우면 프로필/사료 계산기의 몸무게가 사라짐)
    if (latest) await supabase.from('pets').update({ weight_kg: latest.weight_kg }).eq('id', petId)
    qc.invalidateQueries({ queryKey: ['pet', petId] })
    qc.invalidateQueries({ queryKey: ['my-pets'] })
  }

  const add = async () => {
    const w = parseFloat(form.weight_kg)
    if (!w || w <= 0) { setError(t('errInvalidWeight')); return }
    setSaving(true); setError(null)
    const { error: insErr } = await supabase.from('weight_logs').insert({
      pet_id: petId,
      weight_kg: w,
      measured_on: form.measured_on,
    })
    setSaving(false)
    if (insErr) { setError(t('errSaveFailed')); return }
    setForm({ weight_kg: '', measured_on: todayKST() })
    setAdding(false)
    // 저장 후 폼이 조용히 닫히면 저장됐는지 확신이 안 든다 — 짧은 완료 토스트로 확인시킨다.
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
    qc.invalidateQueries({ queryKey: ['weight_logs', petId] })
    await syncProfileWeight()
  }

  const remove = async (id: string) => {
    setError(null)
    setDeleting(true)
    const { error: delErr } = await supabase.from('weight_logs').delete().eq('id', id)
    setDeleting(false)
    // 실패 시 확인 모달을 닫고 상단에 에러를 노출한다(모달 뒤에 가려지지 않도록).
    if (delErr) { setConfirmDeleteId(null); setError(t('errDeleteFailed')); return }
    setConfirmDeleteId(null)
    qc.invalidateQueries({ queryKey: ['weight_logs', petId] })
    await syncProfileWeight()
  }

  const latest = logs.length ? logs[logs.length - 1] : null
  const prev = logs.length > 1 ? logs[logs.length - 2] : null
  const diff = latest && prev ? +(latest.weight_kg - prev.weight_kg).toFixed(2) : null
  // 목표까지 남은 양 (+면 감량, -면 증량 필요)
  const toGoal = latest && targetWeight ? +(latest.weight_kg - targetWeight).toFixed(2) : null

  const reversedLogs = [...logs].reverse()
  const visibleLogs = showAll ? reversedLogs : reversedLogs.slice(0, 5)

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-gray-900">{t('title')}</h2>
        <button
          onClick={() => setAdding(a => !a)}
          className="text-sm text-primary-600 font-semibold"
        >
          {adding ? tc('cancel') : t('addRecord')}
        </button>
      </div>

      {error && !adding && <p className="text-sm text-red-500">{error}</p>}

      {/* 최근 체중 + 변화 */}
      {latest && (
        <div className="flex items-end gap-2">
          <span className="text-2xl font-bold text-primary-600">{latest.weight_kg}kg</span>
          {diff !== null && diff !== 0 && (
            <span className={`text-sm font-medium ${diff > 0 ? 'text-red-500' : 'text-blue-500'}`}>
              {diff > 0 ? '▲' : '▼'} {Math.abs(diff)}kg
            </span>
          )}
          <span className="text-xs text-gray-400 ml-auto">{t('latestMeasured', { date: latest.measured_on })}</span>
        </div>
      )}

      {/* 목표 체중 */}
      <div className="flex items-center gap-2 text-sm">
        <span className="text-gray-400">{t('goalLabel')}</span>
        {editingGoal ? (
          <div className="flex items-center gap-1.5 ml-auto">
            <input
              className="input py-1 w-24 text-sm"
              type="number" inputMode="decimal" step="0.1" min="0"
              placeholder={t('goalPlaceholder')}
              value={goalInput}
              onChange={e => setGoalInput(e.target.value)}
              autoFocus
            />
            <button
              onClick={() => { const v = parseFloat(goalInput); saveGoal(v > 0 ? v : null) }}
              disabled={goalSaving}
              className="text-xs text-primary-600 font-semibold"
            >{tc('save')}</button>
            <button onClick={() => setEditingGoal(false)} className="text-xs text-gray-400">{tc('cancel')}</button>
          </div>
        ) : targetWeight ? (
          <div className="flex items-center gap-2 ml-auto">
            <span className="font-semibold text-gray-700">{targetWeight}kg</span>
            {toGoal !== null && (
              <span className={`text-xs font-medium ${Math.abs(toGoal) < 0.05 ? 'text-green-600' : toGoal > 0 ? 'text-red-500' : 'text-blue-500'}`}>
                {Math.abs(toGoal) < 0.05 ? t('goalReached') : t('goalRemain', { kg: Math.abs(toGoal), dir: toGoal > 0 ? t('goalLose') : t('goalGain') })}
              </span>
            )}
            <button onClick={() => { setGoalInput(String(targetWeight)); setEditingGoal(true) }} className="text-xs text-gray-400">{tc('edit')}</button>
          </div>
        ) : (
          <button onClick={() => { setGoalInput(''); setEditingGoal(true) }} className="ml-auto text-xs text-primary-600 font-medium">{t('goalSet')}</button>
        )}
      </div>

      {/* 추이 그래프 */}
      {logs.length >= 2 && <WeightChart logs={logs} goal={targetWeight} />}

      {/* 추가 폼 */}
      {adding && (
        <div className="space-y-2 bg-gray-50 rounded-lg p-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              className="input"
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              placeholder={t('weightPlaceholder')}
              value={form.weight_kg}
              onChange={e => setForm(f => ({ ...f, weight_kg: e.target.value }))}
              autoFocus
            />
            <input
              className="input"
              type="date"
              value={form.measured_on}
              max={todayKST()}
              onChange={e => setForm(f => ({ ...f, measured_on: e.target.value }))}
            />
          </div>
          {error && <p className="text-sm text-red-500">{error}</p>}
          <button onClick={add} disabled={saving} className="btn-primary w-full py-2 text-sm">
            {saving ? tc('saving') : tc('save')}
          </button>
        </div>
      )}

      {/* 목록 */}
      {logs.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-3">{t('empty')}</p>
      ) : (
        <div className="space-y-1">
          {visibleLogs.map(log => (
            <div key={log.id} className="flex items-center text-sm py-1">
              <span className="text-gray-400 w-24">{log.measured_on}</span>
              <span className="font-medium text-gray-800">{log.weight_kg}kg</span>
              {/* 삭제 확인은 앱 공용 ConfirmModal 로 통일(예전엔 이 행만 인라인 텍스트 확인이었다). */}
              <button
                onClick={() => setConfirmDeleteId(log.id)}
                className="ml-auto text-xs text-gray-400 hover:text-red-500 px-2 py-1 -my-1 rounded"
                aria-label={`${log.measured_on} ${log.weight_kg}kg ${tc('delete')}`}
              >
                {tc('delete')}
              </button>
            </div>
          ))}
          {logs.length > 5 && (
            <button
              onClick={() => setShowAll(v => !v)}
              className="w-full text-xs text-primary-600 font-medium pt-1 hover:underline"
            >
              {showAll ? t('collapse') : t('showMore', { count: logs.length - 5 })}
            </button>
          )}
        </div>
      )}

      {/* 저장 완료 토스트 — 화면 하단 중앙에 잠깐 뜬다 (앱 공용 저장 토스트와 동일 패턴) */}
      {saved && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-[60] flex items-center gap-1.5 rounded-full bg-gray-900 text-white text-sm font-medium px-4 py-2 shadow-lg" role="status">
          <span aria-hidden>✓</span> {tc('saved')}
        </div>
      )}

      {confirmDeleteId && (
        <ConfirmModal
          title={t('deleteTitle')}
          description={t('deleteConfirm')}
          confirmLabel={tc('delete')}
          destructive
          busy={deleting}
          onConfirm={() => remove(confirmDeleteId)}
          onCancel={() => setConfirmDeleteId(null)}
        />
      )}
    </div>
  )
}

/** 의존성 없는 SVG 체중 추이 차트 (y축 라벨·영역·기준선·목표선·최근값 강조) */
function WeightChart({ logs, goal = null }: { logs: WeightLog[]; goal?: number | null }) {
  const t = useTranslations('weight')
  const W = 300, H = 120
  const padL = 34, padR = 10, padT = 12, padB = 20 // 좌측 y라벨/하단 날짜 여백
  const innerW = W - padL - padR
  const innerH = H - padT - padB

  const weights = logs.map(l => l.weight_kg)
  const rawMin = Math.min(...weights)
  const rawMax = Math.max(...weights)
  // 목표선이 데이터 범위 밖이면 보이도록 범위에 포함
  const lo = goal != null ? Math.min(rawMin, goal) : rawMin
  const hi = goal != null ? Math.max(rawMax, goal) : rawMax
  // 위아래 약간의 여백을 둬 선이 가장자리에 붙지 않게
  const span = hi - lo || 1
  const min = lo - span * 0.15
  const max = hi + span * 0.15
  const range = max - min || 1

  const x = (i: number) => padL + (logs.length === 1 ? innerW / 2 : (i / (logs.length - 1)) * innerW)
  const y = (w: number) => padT + (1 - (w - min) / range) * innerH

  const pts = logs.map((l, i) => ({ x: x(i), y: y(l.weight_kg), w: l.weight_kg, d: l.measured_on }))
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`

  const last = pts[pts.length - 1]
  const fmtDate = (d: string) => d.slice(5).replace('-', '.') // MM.DD

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 120 }}>
      <defs>
        <linearGradient id="wfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2d8a42" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#2d8a42" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* y축 기준선 + 라벨 (최소/최대 실제값) */}
      {[rawMax, rawMin].map((val, i) => {
        const yy = y(val)
        return (
          <g key={i}>
            <line x1={padL} y1={yy} x2={W - padR} y2={yy} stroke="#e5e7eb" strokeWidth="1" strokeDasharray="3 3" />
            <text x={padL - 6} y={yy + 3} textAnchor="end" fontSize="9" fill="#9ca3af">{val}kg</text>
          </g>
        )
      })}

      {/* 목표 체중선 (점선) */}
      {goal != null && (
        <g>
          <line x1={padL} y1={y(goal)} x2={W - padR} y2={y(goal)} stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="4 3" />
          <text x={W - padR} y={Math.max(y(goal) - 3, padT + 8)} textAnchor="end" fontSize="9" fontWeight="600" fill="#d97706">{t('chartGoal', { kg: goal })}</text>
        </g>
      )}

      {/* 영역 + 선 */}
      <path d={area} fill="url(#wfill)" />
      <path d={line} fill="none" stroke="#2d8a42" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

      {/* 포인트 */}
      {pts.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={i === pts.length - 1 ? 3.5 : 2} fill="#2d8a42" />
      ))}

      {/* 최근값 강조 라벨 */}
      <text
        x={Math.min(last.x, W - padR - 2)}
        y={Math.max(last.y - 7, padT + 7)}
        textAnchor="end"
        fontSize="10"
        fontWeight="700"
        fill="#1f6e32"
      >
        {last.w}kg
      </text>

      {/* 시작/끝 날짜 */}
      <text x={padL} y={H - 6} textAnchor="start" fontSize="9" fill="#9ca3af">{fmtDate(pts[0].d)}</text>
      <text x={W - padR} y={H - 6} textAnchor="end" fontSize="9" fill="#9ca3af">{fmtDate(last.d)}</text>
    </svg>
  )
}
