/**
 * 많은 id 로 `.in()` 조회할 때 쓰는 공용 도우미.
 *
 * - PostgREST 는 `.in()` 값을 URL 에 싣기 때문에 uuid 수백 개면 주소 길이 한도로 요청이 실패한다.
 * - Supabase 는 한 번에 최대 1000행(max-rows)만 돌려줘서, 그 이상은 오류 없이 잘린다.
 *
 * 그래서 id 를 묶음(chunkSize)으로 나누고, 묶음마다 range 로 페이지를 넘기며 끝까지 읽는다.
 * build 는 반드시 정렬(order)을 포함해야 페이지 경계에서 행이 빠지거나 겹치지 않는다.
 */
export type BatchResult<T> = { data: T[]; error: { message: string } | null }

type PageResponse<T> = { data: T[] | null; error: { message: string } | null }

export function chunkArray<T>(arr: readonly T[], size: number): T[][] {
  if (size <= 0) throw new Error('chunk size must be positive')
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

export async function fetchAllByIds<T>(
  ids: readonly string[],
  build: (chunk: string[], from: number, to: number) => PromiseLike<PageResponse<T>>,
  opts: { chunkSize?: number; pageSize?: number } = {},
): Promise<BatchResult<T>> {
  const chunkSize = opts.chunkSize ?? 100
  const pageSize = opts.pageSize ?? 1000
  const unique = Array.from(new Set(ids))
  const data: T[] = []
  for (const part of chunkArray(unique, chunkSize)) {
    for (let from = 0; ; from += pageSize) {
      const { data: page, error } = await build(part, from, from + pageSize - 1)
      if (error) return { data, error }
      const rows = page ?? []
      data.push(...rows)
      if (rows.length < pageSize) break
    }
  }
  return { data, error: null }
}

/**
 * id 목록 없이 조건으로만 읽는 조회를 페이지로 끝까지 읽는다 (예: 푸시 옵트인 사용자 전체).
 * build 는 반드시 정렬(order)을 포함할 것.
 */
export async function fetchAllPages<T>(
  build: (from: number, to: number) => PromiseLike<PageResponse<T>>,
  opts: { pageSize?: number } = {},
): Promise<BatchResult<T>> {
  const pageSize = opts.pageSize ?? 1000
  const data: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data: page, error } = await build(from, from + pageSize - 1)
    if (error) return { data, error }
    const rows = page ?? []
    data.push(...rows)
    if (rows.length < pageSize) break
  }
  return { data, error: null }
}
