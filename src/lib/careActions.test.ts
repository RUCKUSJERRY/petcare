import { describe, expect, it } from 'vitest'
import { carryRecurrence } from './careActions'

const every2w = JSON.stringify({ freq: 'day', interval: 14 })

describe('carryRecurrence', () => {
  it('라인 최신 기록이 반복이면 규칙을 이어받고 이번 기록 기준으로 다음 예정일을 굴린다', () => {
    const r = carryRecurrence({ event_on: '2026-12-01', recur_rule: every2w }, '2026-12-13')
    expect(r?.recur_rule).toBe(every2w)
    expect(r?.next_due_on).toBe('2026-12-27')
  })
  it('반복이 아니거나 기록이 없으면 붙이지 않는다', () => {
    expect(carryRecurrence({ event_on: '2026-12-01', recur_rule: null }, '2026-12-13')).toBeNull()
    expect(carryRecurrence(null, '2026-12-13')).toBeNull()
  })
  it('과거 날짜로 남긴 기록(최신이 아님)은 일정에 영향이 없어 붙이지 않는다', () => {
    expect(carryRecurrence({ event_on: '2026-12-10', recur_rule: every2w }, '2026-12-05')).toBeNull()
  })
})
