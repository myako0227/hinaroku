import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listReservations, markRecorded, openDb, upsertReservation, type ReservationRow } from './db'
import type { Config, Secrets } from './config'
import {
  decideRecording,
  isOnAirReservation,
  keywordDirName,
  liveRecordKey,
  MAX_PATH_LENGTH,
  nhkOutputPath,
  radikoDirName,
  radikoFileName,
  radikoOutputTarget,
  RADIKO_TIMEFREE_DAYS,
  recordDueReservations,
  stampToDate,
  startOnAirRecordings,
} from './record-run'

const NOW = new Date(2026, 6, 9, 12, 0, 0) // 2026-07-09 12:00 ローカル(JST)

function stamp(offsetMinutes: number): string {
  const d = new Date(NOW.getTime() + offsetMinutes * 60_000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function row(partial: Partial<ReservationRow>): ReservationRow {
  return {
    id: 1,
    source: 'radiko',
    station_id: 'TBS',
    station_name: '',
    area_id: '',
    program_id: '',
    title: 'テスト番組',
    ft: '',
    to_time: '',
    url: '',
    matched_keyword: 'k',
    matched_field: 'title',
    params: '{}',
    status: 'pending',
    created_at: '',
    ...partial,
  }
}

const withTool = { hasFfmpeg: true, timefreeDays: RADIKO_TIMEFREE_DAYS }

describe('radikoFileName', () => {
  it('番組名_局_YYYYMMDDHHMM（秒を落とす）になる', () => {
    expect(radikoFileName(row({ title: '丹生明里 HAPPY CARAVAN', station_id: 'TBS', ft: '20260711190000' }))).toBe(
      '丹生明里 HAPPY CARAVAN_TBS_202607111900',
    )
  })
  it('Windows 禁止文字は全角化して残す', () => {
    expect(radikoFileName(row({ title: 'A/B:C', station_id: 'QRR', ft: '20260711013000' }))).toBe(
      'A／B：C_QRR_202607110130',
    )
  })
  it('番組名が空なら局IDで代替する', () => {
    expect(radikoFileName(row({ title: '', station_id: 'LFR', ft: '20260711010000' }))).toBe('LFR_LFR_202607110100')
  })
})

describe('radikoDirName', () => {
  it('番組名をフォルダ名にする（禁止文字は全角化）', () => {
    expect(radikoDirName(row({ title: '22/7 Action！', station_id: 'JORF' }))).toBe('22／7 Action！')
  })
  it('番組名が空なら局IDで代替し、長すぎる名前は切る', () => {
    expect(radikoDirName(row({ title: '', station_id: 'LFR' }))).toBe('LFR')
    expect(radikoDirName(row({ title: 'あ'.repeat(200), station_id: 'LFR' }))).toBe('あ'.repeat(80))
  })
})

describe('キーワードフォルダ', () => {
  const ft = '20260711190000'
  const longest = (t: { outputDir: string; fileName: string }) => join(t.outputDir, `${t.fileName}_ライブ (99).m4a`)

  it('キーワード/番組名の下に保存し、手動予約はキーワードフォルダを作らない', () => {
    const r = row({ title: '番組X', matched_keyword: '田中|佐藤', ft })
    expect(radikoOutputTarget('/out', r).outputDir).toBe(join(resolve('/out'), '田中｜佐藤', '番組X'))
    expect(nhkOutputPath('/out', r)).toBe(join(resolve('/out'), '田中｜佐藤', `nhk_TBS_${ft}.m4a`))
    const manual = row({ title: '番組X', matched_keyword: '(手動) 田中', matched_field: 'manual', ft })
    expect(radikoOutputTarget('/out', manual).outputDir).toBe(join(resolve('/out'), '番組X'))
  })
  it('長いキーワードは切り詰める', () => {
    expect(keywordDirName(row({ matched_keyword: 'あ'.repeat(200) }))).toBe('あ'.repeat(40))
  })
  it('超過分はまずキーワードフォルダから削り、番組名は残す', () => {
    const r = row({ title: 'あ'.repeat(55), matched_keyword: 'い'.repeat(40), ft })
    const target = radikoOutputTarget(`/${'d'.repeat(80)}`, r)
    expect(longest(target).length).toBe(MAX_PATH_LENGTH)
    expect(target.outputDir.endsWith('あ'.repeat(55))).toBe(true)
    expect(target.fileName.startsWith(`${'あ'.repeat(55)}_`)).toBe(true)
  })
  it('番組名もキーワードも長いとき、ライブの保存名を含めて上限内に収める', () => {
    const r = row({ title: 'あ'.repeat(200), matched_keyword: 'い'.repeat(200), ft })
    const target = radikoOutputTarget(`/${'d'.repeat(80)}`, r)
    expect(longest(target).length).toBeLessThanOrEqual(MAX_PATH_LENGTH)
    expect(target.fileName.endsWith('_TBS_202607111900')).toBe(true)
  })
})

describe('stampToDate', () => {
  it('YYYYMMDDHHMMSS をローカル Date に変換する', () => {
    const d = stampToDate('20260709120000')
    expect(d?.getFullYear()).toBe(2026)
    expect(d?.getMonth()).toBe(6)
    expect(d?.getDate()).toBe(9)
    expect(d?.getHours()).toBe(12)
  })
  it('不正な形式は null', () => {
    expect(stampToDate('')).toBeNull()
    expect(stampToDate('2026-07-09')).toBeNull()
  })
})

describe('decideRecording — radiko（タイムフリー）', () => {
  it('ffmpeg 未設定なら skip-no-tool', () => {
    const r = row({ source: 'radiko', ft: stamp(-90), to_time: stamp(-30) })
    expect(decideRecording(r, NOW, { hasFfmpeg: false, timefreeDays: 30 })).toBe('skip-no-tool')
  })
  it('放送開始前は skip-not-ended（待機）', () => {
    const r = row({ source: 'radiko', ft: stamp(10), to_time: stamp(70) })
    expect(decideRecording(r, NOW, withTool)).toBe('skip-not-ended')
  })
  it('放送中でライブ未録音なら record-live（途中からライブ録音）', () => {
    const r = row({ source: 'radiko', ft: stamp(-10), to_time: stamp(50) })
    expect(decideRecording(r, NOW, withTool)).toBe('record-live')
  })
  it('放送中でもライブ録音済みなら、終了（タイムフリー確定）まで skip-not-ended', () => {
    const r = row({ source: 'radiko', ft: stamp(-10), to_time: stamp(50) })
    expect(decideRecording(r, NOW, { ...withTool, liveRecorded: true })).toBe('skip-not-ended')
  })
  it('ライブ録音済みでも、放送終了後は record（タイムフリーも保存する）', () => {
    const r = row({ source: 'radiko', ft: stamp(-90), to_time: stamp(-30) })
    expect(decideRecording(r, NOW, { ...withTool, liveRecorded: true })).toBe('record')
  })
  it('放送終了後〜30日以内は record', () => {
    const r = row({ source: 'radiko', ft: stamp(-90), to_time: stamp(-30) })
    expect(decideRecording(r, NOW, withTool)).toBe('record')
  })
  it('タイムフリー期限(30日)超過は skip-missed', () => {
    const r = row({ source: 'radiko', ft: stamp(-31 * 24 * 60 - 60), to_time: stamp(-31 * 24 * 60) })
    expect(decideRecording(r, NOW, withTool)).toBe('skip-missed')
  })
  it('終了時刻不明は安全側で skip-not-ended', () => {
    const r = row({ source: 'radiko', ft: stamp(-90), to_time: '' })
    expect(decideRecording(r, NOW, withTool)).toBe('skip-not-ended')
  })
})

describe('decideRecording — NHK（ライブのみ）', () => {
  it('放送開始前は skip-future（待機）', () => {
    const r = row({ source: 'nhk', station_id: 'r1', ft: stamp(60), to_time: stamp(120) })
    expect(decideRecording(r, NOW, withTool)).toBe('skip-future')
  })
  it('放送中(now∈[開始,終了])は record', () => {
    const r = row({ source: 'nhk', station_id: 'r1', ft: stamp(-10), to_time: stamp(50) })
    expect(decideRecording(r, NOW, withTool)).toBe('record')
  })
  it('放送終了後は skip-missed（タイムフリー無し＝取り逃し）', () => {
    const r = row({ source: 'nhk', station_id: 'r1', ft: stamp(-120), to_time: stamp(-60) })
    expect(decideRecording(r, NOW, withTool)).toBe('skip-missed')
  })
})

describe('recordDueReservations — podcast は録音対象外', () => {
  const config = {
    output_dir: '/out',
    radiko: { area_free: false, stations: [] },
    nhk: { areas: [], services: ['r1'] },
    tools: { ffmpeg_path: 'ffmpeg' },
    notify: { ntfy_topic: '' },
  } satisfies Config
  const secrets = { radiko: { mail: '', password: '' } } satisfies Secrets

  it('pending の podcast 予約には触れず（recorded/failed/skipped いずれにもしない）', async () => {
    const db = openDb(':memory:')
    upsertReservation(db, {
      source: 'podcast',
      stationId: 'show',
      stationName: 'Show',
      areaId: '',
      programId: 'ep-1',
      title: 'エピソード',
      ft: '20260708050000',
      toTime: '',
      url: 'https://cdn.example.com/ep.mp3',
      matchedKeyword: 'k',
      matchedField: 'title',
    })
    const result = await recordDueReservations({ db, config, secrets })
    expect(result).toEqual({ recorded: 0, failed: 0, skipped: 0, pending: 0, live: 0 })
    expect(listReservations(db)[0].status).toBe('pending') // download-run 側で扱うため pending 維持
    db.close()
  })
})

describe('放送中の予約の録音（isOnAirReservation / startOnAirRecordings / 定期実行）', () => {
  const config = {
    output_dir: '/out',
    radiko: { area_free: false, stations: [] },
    nhk: { areas: [], services: ['r1'] },
    tools: { ffmpeg_path: 'ffmpeg' },
    notify: { ntfy_topic: '' },
  } satisfies Config
  const secrets = { radiko: { mail: '', password: '' } } satisfies Secrets

  function addReservation(
    db: ReturnType<typeof openDb>,
    source: 'radiko' | 'nhk',
    station: string,
    ft: string,
    to: string,
  ) {
    upsertReservation(db, {
      source,
      stationId: station,
      stationName: station,
      areaId: '',
      programId: '',
      title: `${source}-${ft}`,
      ft,
      toTime: to,
      url: '',
      matchedKeyword: 'k',
      matchedField: 'title',
    })
  }

  it('isOnAirReservation: radiko は開始〜終了、NHK は前後 30 秒の録音ウィンドウで判定する', () => {
    expect(isOnAirReservation({ source: 'radiko', ft: stamp(-10), to_time: stamp(50) }, NOW)).toBe(true)
    expect(isOnAirReservation({ source: 'radiko', ft: stamp(10), to_time: stamp(70) }, NOW)).toBe(false)
    expect(isOnAirReservation({ source: 'radiko', ft: stamp(-90), to_time: stamp(-30) }, NOW)).toBe(false)
    expect(isOnAirReservation({ source: 'nhk', ft: stamp(-10), to_time: stamp(50) }, NOW)).toBe(true)
    // NHK は開始 30 秒前から対象（予約直後の起動で頭を逃さない）
    const soon = new Date(NOW.getTime() + 20_000)
    const ft = stamp(0).slice(0, 12) + '20'
    expect(isOnAirReservation({ source: 'nhk', ft, to_time: stamp(60) }, NOW)).toBe(true)
    expect(isOnAirReservation({ source: 'radiko', ft, to_time: stamp(60) }, NOW)).toBe(false)
    expect(soon > NOW).toBe(true)
    expect(isOnAirReservation({ source: 'podcast', ft: stamp(-10), to_time: stamp(50) }, NOW)).toBe(false)
  })

  it('liveRecordKey はタイムフリーの記録キーと別（互いの記録を打ち消さない）', () => {
    const r = row({ source: 'radiko', ft: '20260709110000', to_time: '20260709130000' })
    expect(liveRecordKey(r)).not.toBe(liveRecordKey({ ...r, ft: '20260709120000' }))
    expect(liveRecordKey(r).endsWith('|live')).toBe(true)
  })

  it('startOnAirRecordings: 放送中の pending だけ起動し、ライブ録音済みの radiko は起動しない', async () => {
    const db = openDb(':memory:')
    addReservation(db, 'radiko', 'TBS', stamp(-10), stamp(50)) // 放送中（ライブ未録音）→ 起動
    addReservation(db, 'radiko', 'QRR', stamp(-20), stamp(40)) // 放送中（ライブ録音済み）→ 起動しない
    addReservation(db, 'nhk', 'r1', stamp(-5), stamp(55)) // 放送中 → 起動
    addReservation(db, 'radiko', 'LFR', stamp(30), stamp(90)) // 開始前 → 起動しない
    addReservation(db, 'radiko', 'RN1', stamp(-90), stamp(-30)) // 終了済み → 起動しない
    const rows = listReservations(db)
    const qrr = rows.find((r) => r.station_id === 'QRR')!
    markRecorded(db, {
      source: 'radiko',
      key: liveRecordKey(qrr),
      stationId: 'QRR',
      title: 'x',
      filePath: '/out/x.m4a',
    })

    const started: number[] = []
    const n = await startOnAirRecordings(db, {
      now: NOW,
      start: async (id) => {
        started.push(id)
        return true
      },
    })
    const ids = (station: string): number => rows.find((r) => r.station_id === station)!.id
    expect(n).toBe(2)
    expect(started.sort()).toEqual([ids('TBS'), ids('r1')].sort())
    db.close()
  })

  it('startOnAirRecordings: 起動に失敗した予約は数えない', async () => {
    const db = openDb(':memory:')
    addReservation(db, 'nhk', 'r1', stamp(-5), stamp(55))
    expect(await startOnAirRecordings(db, { now: NOW, start: async () => false })).toBe(0)
    db.close()
  })

  it('定期実行: ライブ録音の起動に失敗したら live に数えず pending にする', async () => {
    const db = openDb(':memory:')
    addReservation(db, 'radiko', 'TBS', stamp(-10), stamp(50))
    const result = await recordDueReservations({ db, config, secrets, now: NOW, startLive: async () => false })
    expect(result).toMatchObject({ live: 0, pending: 1 })
    expect(listReservations(db)[0].status).toBe('pending')
    db.close()
  })

  it('定期実行: 放送中の radiko は別プロセスでライブ録音を始め、予約は pending のまま（バッチはブロックしない）', async () => {
    const db = openDb(':memory:')
    addReservation(db, 'radiko', 'TBS', stamp(-10), stamp(50))
    const started: number[] = []
    const result = await recordDueReservations({
      db,
      config,
      secrets,
      now: NOW,
      startLive: async (id) => {
        started.push(id)
        return true
      },
    })
    expect(result).toMatchObject({ live: 1, recorded: 0, failed: 0 })
    expect(started).toHaveLength(1)
    expect(listReservations(db)[0].status).toBe('pending')
    db.close()
  })

  it('定期実行: ライブ録音済みの放送中 radiko は、起動せず終了まで待つ', async () => {
    const db = openDb(':memory:')
    addReservation(db, 'radiko', 'TBS', stamp(-10), stamp(50))
    const res = listReservations(db)[0]
    markRecorded(db, {
      source: 'radiko',
      key: liveRecordKey(res),
      stationId: 'TBS',
      title: 'x',
      filePath: '/out/x.m4a',
    })
    const started: number[] = []
    const result = await recordDueReservations({
      db,
      config,
      secrets,
      now: NOW,
      startLive: async (id) => {
        started.push(id)
        return true
      },
    })
    expect(started).toEqual([])
    expect(result).toMatchObject({ live: 0, pending: 1 })
    db.close()
  })
})
