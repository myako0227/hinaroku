import { describe, expect, it } from 'vitest'
import { isLocalRequest, type RequestOriginInfo } from './local-request'

const request = (over: Partial<RequestOriginInfo>): boolean =>
  isLocalRequest({ method: 'POST', host: 'localhost:4939', origin: null, fetchSite: null, ...over })

describe('isLocalRequest', () => {
  it('この PC の画面からの操作は通す', () => {
    expect(request({ origin: 'http://localhost:4939', fetchSite: 'same-origin' })).toBe(true)
    expect(request({ host: '127.0.0.1:4939', origin: 'http://127.0.0.1:4939' })).toBe(true)
    expect(request({})).toBe(true)
  })

  it('他の名前や IP アドレス宛ては、読み取りも拒否する', () => {
    expect(request({ method: 'GET', host: '192.168.0.10:4939' })).toBe(false)
    expect(request({ method: 'GET', host: 'evil.example:4939' })).toBe(false)
    expect(request({ method: 'GET', host: null })).toBe(false)
  })

  it('別のサイトからの書き込みは拒否する', () => {
    expect(request({ origin: 'https://evil.example' })).toBe(false)
    expect(request({ origin: 'null' })).toBe(false)
    expect(request({ origin: 'http://localhost:3000' })).toBe(false)
    expect(request({ fetchSite: 'cross-site' })).toBe(false)
  })
})
