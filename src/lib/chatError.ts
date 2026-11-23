/**
 * useChat 오류 > 화면 문구. 서버(/api/chat)는 4xx/5xx 에 {message, upsell} JSON 을 주고,
 * AI SDK 는 그 본문을 error.message 로 넘긴다. 파싱이 안 되면(네트워크 등) 일반 문구.
 */
export function chatErrorInfo(err: Error | undefined): { message: string | null; upsell: boolean } | null {
  if (!err) return null
  try {
    const body = JSON.parse(err.message) as { message?: unknown; upsell?: unknown }
    return { message: typeof body.message === 'string' ? body.message : null, upsell: body.upsell === 'premium' }
  } catch {
    return { message: null, upsell: false }
  }
}
