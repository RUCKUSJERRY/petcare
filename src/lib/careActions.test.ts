import { describe, expect, it } from 'vitest'
import { carryRecurrence, completeCareToday } from './careActions'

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

describe('completeCareToday', () => {
  function fakeClient() {
    const calls: { op: string; payload: unknown; id?: string }[] = []
    const client = {
      from: () => ({
        insert: async (payload: unknown) => { calls.push({ op: 'insert', payload }); return { error: null } },
        update: (payload: unknown) => ({
          eq: async (_col: string, id: string) => { calls.push({ op: 'update', payload, id }); return { error: null } },
        }),
      }),
    }
    return { client: client as unknown as Parameters<typeof completeCareToday>[0], calls }
  }

  it('반복 아닌 예정을 완료하면 원래 기록의 예정일을 비운다 (예정일 전 완료가 되살아나지 않게)', async () => {
    const { client, calls } = fakeClient()
    const res = await completeCareToday(client, { pet_id: 'p', category: 'checkup', title: '건강검진', record_id: 'r1' }, '2026-12-28')
    expect(res.error).toBeNull()
    expect(calls.map(c => c.op)).toEqual(['insert', 'update'])
    expect(calls[1]).toMatchObject({ payload: { next_due_on: null }, id: 'r1' })
  })

  it('반복 예정은 원래 기록을 건드리지 않고 다음 예정일만 새 기록에 넣는다', async () => {
    const { client, calls } = fakeClient()
    await completeCareToday(client, { pet_id: 'p', category: 'bath', title: '목욕', recur_rule: every2w, record_id: 'r1' }, '2026-12-28')
    expect(calls.map(c => c.op)).toEqual(['insert'])
  })
})
