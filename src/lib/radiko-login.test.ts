import { describe, expect, test } from 'vitest'
import { parseRadikoLogin } from './radiko-login'

describe('parseRadikoLogin', () => {
  test('セッションとエリアフリーを読む', () => {
    expect(parseRadikoLogin('{"radiko_session":"s","areafree":"1"}')).toMatchObject({ areaFree: true })
    expect(parseRadikoLogin('{"radiko_session":"s","areafree":0}')).toMatchObject({ areaFree: false })
  })

  test('セッションがない応答は失敗', () => {
    expect(parseRadikoLogin('{"status":401}')).toBeNull()
    expect(parseRadikoLogin('<html>')).toBeNull()
  })
})
