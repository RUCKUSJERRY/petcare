import { describe, it, expect } from 'vitest'
import { chunkArray, fetchAllByIds } from './batchQuery'

describe('chunkArray', () => {
  it('정해진 크기로 나누고 마지막 묶음은 남은 만큼', () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunkArray([], 3)).toEqual([])
  })
})

describe('fetchAllByIds', () => {
  // id 마다 행 n 개를 가진 가짜 테이블
  const table = (perId: number, ids: string[]) =>
    ids.flatMap(id => Array.from({ length: perId }, (_, i) => ({ id, i })))

  it('id 를 묶음으로 나눠 조회하고 묶음마다 페이지를 끝까지 읽는다', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => `u${i}`)
    const rows = table(3, ids)
    const calls: { chunk: string[]; from: number; to: number }[] = []
    const res = await fetchAllByIds(ids, async (chunk, from, to) => {
      calls.push({ chunk, from, to })
      const hit = rows.filter(r => chunk.includes(r.id))
      return { data: hit.slice(from, to + 1), error: null }
    }, { chunkSize: 2, pageSize: 4 })
    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(15)
    // 2개 id 묶음 = 6행 > 페이지 2번, 마지막 묶음(1개 id) = 3행 > 1번
    expect(calls.map(c => c.chunk.length)).toEqual([2, 2, 2, 2, 1])
    expect(calls[1]).toMatchObject({ from: 4, to: 7 })
  })

  it('중복 id 는 한 번만 보내고, 오류가 나면 그때까지 읽은 것과 오류를 돌려준다', async () => {
    let n = 0
    const res = await fetchAllByIds(['a', 'a', 'b'], async (chunk) => {
      n++
      if (chunk.includes('b')) return { data: null, error: { message: 'boom' } }
      return { data: [{ id: 'a' }], error: null }
    }, { chunkSize: 1 })
    expect(n).toBe(2)
    expect(res.data).toEqual([{ id: 'a' }])
    expect(res.error?.message).toBe('boom')
  })
})
