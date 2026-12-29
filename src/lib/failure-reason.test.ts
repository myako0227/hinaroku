import { describe, expect, it } from 'vitest'
import { openDb, updateReservationStatus, upsertReservation, listReservations } from './db'
import { failureReason } from './failure-reason'
import { RadikoTimefreeUnavailableError } from './radiko'

const forbidden = new Error('ffmpeg が異常終了しました (code=3436169992): s://example/tf/playlist.m3u8?lsid=abc')

describe('failureReason', () => {
  it.each([
    [
      'エリアフリーなしで拒否された',
      forbidden,
      false,
      '録音できませんでした。地域外の放送局の録音には、エリアフリープランかダブルプランの契約が必要です',
    ],
    [
      'エリアフリーありで拒否された',
      forbidden,
      true,
      '録音できませんでした。radiko の契約内容と配信期限を確認してください',
    ],
    [
      '配信が無い',
      new Error('ffmpeg が異常終了しました (code=3419392776): x'),
      false,
      '配信が終了しているため、録音できません',
    ],
    [
      'タイムフリー非対応',
      new RadikoTimefreeUnavailableError('x'),
      false,
      'この放送局は、タイムフリーに対応していません',
    ],
    [
      'ログイン失敗',
      new Error('radiko プレミアムのログインに失敗しました（…）'),
      true,
      'radiko にログインできませんでした。設定画面でメールアドレスとパスワードを確認してください',
    ],
    [
      '認証失敗',
      new Error('radiko auth2 に失敗しました'),
      false,
      'radiko に接続できませんでした。時間をおいて再試行してください',
    ],
    [
      'ffmpeg が無い',
      new Error('spawn ffmpeg ENOENT'),
      false,
      'ffmpeg が見つかりません。start.bat から起動し直してください',
    ],
    ['空き容量なし', new Error('ENOSPC: no space left on device'), false, '保存先の空き容量が足りません'],
    [
      '書き込めない',
      new Error('EPERM: operation not permitted, mkdir'),
      false,
      '保存先フォルダに書き込めません。設定画面で保存先を確認してください',
    ],
    ['通信失敗', new TypeError('fetch failed'), false, '通信に失敗しました。インターネット接続を確認してください'],
    ['分からないエラー', new Error('想定外 https://example.com/?lsid=abc'), false, '録音に失敗しました'],
  ])('%s', (_, error, areaFree, expected) => {
    expect(failureReason(error, areaFree)).toBe(expected)
  })
})

describe('失敗の理由の保存', () => {
  it('失敗にしたときに理由を記録し、次に理由なしで失敗したら残さない', () => {
    const db = openDb(':memory:')
    upsertReservation(db, {
      source: 'radiko',
      stationId: 'BSS',
      stationName: 'BSSラジオ',
      areaId: 'JP31',
      programId: '',
      title: '番組',
      ft: '20261226190000',
      toTime: '20261226190500',
      url: '',
      matchedKeyword: '(手動)',
      matchedField: 'manual',
    })
    const id = listReservations(db)[0]!.id

    updateReservationStatus(db, id, 'failed', new Date(), '理由')
    expect(listReservations(db)[0]!.failed_reason).toBe('理由')

    updateReservationStatus(db, id, 'failed')
    expect(listReservations(db)[0]!.failed_reason).toBe('')
    db.close()
  })
})
