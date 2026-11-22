import { describe, expect, it } from 'vitest'
import { chatErrorInfo } from './chatError'

describe('chatErrorInfo', () => {
  it('오류가 없으면 null', () => {
    expect(chatErrorInfo(undefined)).toBeNull()
  })

  it('무료 한도 응답이면 서버 문구 + 프리미엄 안내', () => {
    const err = new Error(JSON.stringify({ error: 'free_limit_reached', message: '오늘 무료 AI 대화(5회)를 모두 썼어요.', upsell: 'premium' }))
    expect(chatErrorInfo(err)).toEqual({ message: '오늘 무료 AI 대화(5회)를 모두 썼어요.', upsell: true })
  })

  it('시간당 제한 등 upsell 없는 거절은 문구만', () => {
    const err = new Error(JSON.stringify({ error: 'rate_limited', message: '요청이 많아요.' }))
    expect(chatErrorInfo(err)).toEqual({ message: '요청이 많아요.', upsell: false })
  })

  it('JSON 이 아니면(네트워크 오류 등) 기본 문구로', () => {
    expect(chatErrorInfo(new Error('Failed to fetch'))).toEqual({ message: null, upsell: false })
  })
})
