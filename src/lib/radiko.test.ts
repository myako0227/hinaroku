import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  captureLiveWithRetry,
  type LiveCaptureDeps,
  buildChunkUrl,
  buildLiveUrl,
  buildPartialKey,
  extractRadikoSession,
  ftToUnix,
  pickLiveCreateUrl,
  pickTimefreeCreateUrl,
  RadikoTimefreeUnavailableError,
  splitIntoChunks,
  uniqueOutputPath,
  unixToFt,
} from './radiko'

// 実際の局ストリーム設定（pc_html5）と同じ構造のフィクスチャ。
const STREAM_XML = `<urls>
  <url areafree="0" max_delay="60" timefree="0"><playlist_create_url>https://live-own.example/so/playlist.m3u8</playlist_create_url></url>
  <url areafree="0" max_delay="60" timefree="1"><playlist_create_url>https://tf-own.example/tf/playlist.m3u8</playlist_create_url></url>
  <url areafree="1" max_delay="60" timefree="0"><playlist_create_url>https://live-af.example/so/playlist.m3u8</playlist_create_url></url>
  <url areafree="1" max_delay="60" timefree="1"><playlist_create_url>https://tf-af.example/tf/playlist.m3u8</playlist_create_url></url>
</urls>`

describe('ライブ配信（放送中の録音）', () => {
  it('pickLiveCreateUrl: timefree=0 の /so/ URL を、エリアフリーの有無で選ぶ', () => {
    expect(pickLiveCreateUrl(STREAM_XML, false)).toBe('https://live-own.example/so/playlist.m3u8')
    expect(pickLiveCreateUrl(STREAM_XML, true)).toBe('https://live-af.example/so/playlist.m3u8')
  })

  it('pickLiveCreateUrl: ライブの URL が無ければ null（タイムフリー URL は選ばない）', () => {
    const onlyTimefree =
      '<urls><url areafree="0" timefree="1"><playlist_create_url>https://t.example/tf/playlist.m3u8</playlist_create_url></url></urls>'
    expect(pickLiveCreateUrl(onlyTimefree, false)).toBeNull()
    expect(pickLiveCreateUrl('', false)).toBeNull()
  })

  it('buildLiveUrl: 局 ID・lsid・type=b を付ける', () => {
    const url = new URL(buildLiveUrl('https://live.example/so/playlist.m3u8', 'TBS', 'abc123'))
    expect(url.origin + url.pathname).toBe('https://live.example/so/playlist.m3u8')
    expect(Object.fromEntries(url.searchParams)).toEqual({ station_id: 'TBS', l: '15', lsid: 'abc123', type: 'b' })
  })

  it('タイムフリーが無い場合を表す例外は、一時的な失敗と区別できる', () => {
    const e = new RadikoTimefreeUnavailableError('なし')
    expect(e).toBeInstanceOf(Error)
    expect(e).toBeInstanceOf(RadikoTimefreeUnavailableError)
    expect(new Error('一時的') instanceof RadikoTimefreeUnavailableError).toBe(false)
  })
})

describe('captureLiveWithRetry（ライブ録音の再接続）', () => {
  // 1 回の録音で「何秒進むか・失敗するか・保存された大きさ」を台本で与える偽の依存。
  function fake(script: { advanceSec: number; fail?: boolean; size?: number }[]) {
    let t = 0
    let i = 0
    let n = 0
    const sizes = new Map<string, number>()
    const removed: string[] = []
    const requested: number[] = []
    const deps: LiveCaptureDeps = {
      capture: async (path, seconds) => {
        requested.push(seconds)
        const step = script[i++] ?? { advanceSec: seconds }
        t += step.advanceSec * 1000
        sizes.set(path, step.size ?? (step.advanceSec > 0 ? 100 : 0))
        if (step.fail) throw new Error('切断')
      },
      nextPath: () => `f${++n}.m4a`,
      fileSize: (path) => sizes.get(path) ?? 0,
      remove: (path) => {
        removed.push(path)
      },
      now: () => t,
      sleep: async (ms) => {
        t += ms
      },
    }
    return { deps, removed, requested }
  }

  it('最後まで録れたら 1 ファイル', async () => {
    const f = fake([{ advanceSec: 600 }])
    expect(await captureLiveWithRetry(600, f.deps)).toEqual(['f1.m4a'])
    expect(f.requested).toEqual([600])
  })

  it('途中で切れたら、残りの時間を別ファイルに再接続して録る（途中までのファイルも残す）', async () => {
    const f = fake([{ advanceSec: 200, fail: true }, { advanceSec: 395 }])
    expect(await captureLiveWithRetry(600, f.deps, { retryDelayMs: 5000 })).toEqual(['f1.m4a', 'f2.m4a'])
    // 2 回目は「終了時刻までの残り」だけを録る（600 - 200 - 待ち 5 秒）
    expect(f.requested).toEqual([600, 395])
  })

  it('エラーなしで予定より早く終わった場合も再接続する', async () => {
    const f = fake([{ advanceSec: 100 }, { advanceSec: 495 }])
    expect(await captureLiveWithRetry(600, f.deps, { retryDelayMs: 5000 })).toHaveLength(2)
  })

  it('終了間際（残り 15 秒未満）で切れたら再接続しない', async () => {
    const f = fake([{ advanceSec: 590, fail: true }])
    expect(await captureLiveWithRetry(600, f.deps)).toEqual(['f1.m4a'])
    expect(f.requested).toEqual([600])
  })

  it('1 つも録れなければ最後のエラーを投げ、空のファイルは消す', async () => {
    const steps = Array.from({ length: 5 }, () => ({ advanceSec: 0, fail: true, size: 0 }))
    const f = fake(steps)
    await expect(captureLiveWithRetry(600, f.deps, { retryDelayMs: 1000, maxAttempts: 5 })).rejects.toThrow('切断')
    expect(f.requested).toHaveLength(5)
    expect(f.removed).toEqual(['f1.m4a', 'f2.m4a', 'f3.m4a', 'f4.m4a', 'f5.m4a'])
  })
})

describe('uniqueOutputPath（上書きしない保存名）', () => {
  it('同名が無ければそのまま、あれば (2)(3) と番号を付ける', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hinaroku-unique-'))
    try {
      expect(basename(uniqueOutputPath(dir, '番組_TBS_202607091900_ライブ', 'm4a'))).toBe(
        '番組_TBS_202607091900_ライブ.m4a',
      )
      writeFileSync(join(dir, '番組_TBS_202607091900_ライブ.m4a'), 'live')
      expect(basename(uniqueOutputPath(dir, '番組_TBS_202607091900_ライブ', 'm4a'))).toBe(
        '番組_TBS_202607091900_ライブ (2).m4a',
      )
      writeFileSync(join(dir, '番組_TBS_202607091900_ライブ (2).m4a'), 'live2')
      expect(basename(uniqueOutputPath(dir, '番組_TBS_202607091900_ライブ', 'm4a'))).toBe(
        '番組_TBS_202607091900_ライブ (3).m4a',
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('extractRadikoSession', () => {
  it('ログイン JSON から radiko_session を取り出す', () => {
    expect(extractRadikoSession('{"status":"200","radiko_session":"abc123","areafree":"1"}')).toBe('abc123')
  })
  it('無ければ空文字', () => {
    expect(extractRadikoSession('{"status":"401"}')).toBe('')
  })
})

describe('buildPartialKey', () => {
  it('フルキーの部分文字列を base64 化する（offset=3,length=16）', () => {
    // 'bcd151073c03b352e1ef2fd66c32209da9ca0afa'.slice(3,19) = '151073c03b352e1e'
    expect(buildPartialKey(3, 16)).toBe(Buffer.from('151073c03b352e1e').toString('base64'))
  })
})

describe('ftToUnix / unixToFt（JST 実時刻・TZ非依存）', () => {
  it('JST 2026-07-11 19:00:00 を UNIX 秒に変換して往復できる', () => {
    // 2026-07-11 19:00:00 JST = 2026-07-11 10:00:00 UTC
    const unix = Date.UTC(2026, 6, 11, 10, 0, 0) / 1000
    expect(ftToUnix('20260711190000')).toBe(unix)
    expect(unixToFt(unix)).toBe('20260711190000')
  })
  it('秒省略(12桁)は00秒扱い', () => {
    expect(ftToUnix('202607111900')).toBe(ftToUnix('20260711190000'))
  })
})

describe('splitIntoChunks', () => {
  it('300秒以内は1チャンク（境界は番組の実時刻）', () => {
    const chunks = splitIntoChunks('20260711190000', '20260711190500') // 5分
    expect(chunks).toEqual([{ seekFt: '20260711190000', endFt: '20260711190500', length: 300 }])
  })
  it('300秒超は分割し、最後は端数になる', () => {
    const chunks = splitIntoChunks('20260711190000', '20260711191000') // 10分
    expect(chunks.map((c) => c.length)).toEqual([300, 300])
    expect(chunks[1].seekFt).toBe('20260711190500')
  })
  it('700秒は 300+300+100 に割れる', () => {
    const chunks = splitIntoChunks('20260711190000', '20260711191140') // 11分40秒=700秒
    expect(chunks.map((c) => c.length)).toEqual([300, 300, 100])
    expect(chunks[2].endFt).toBe('20260711191140')
  })
  it('範囲ゼロなら空配列', () => {
    expect(splitIntoChunks('20260711190000', '20260711190000')).toEqual([])
  })
})

describe('pickTimefreeCreateUrl', () => {
  const xml = `<urls>
    <url timefree="0" areafree="0"><playlist_create_url>https://si-f-radiko.smartstream.ne.jp/so/playlist.m3u8</playlist_create_url></url>
    <url timefree="1" areafree="0"><playlist_create_url>https://tf-f-rpaa-radiko.smartstream.ne.jp/tf/playlist.m3u8</playlist_create_url></url>
    <url timefree="1" areafree="1"><playlist_create_url>https://tf-c-rpaa-radiko.smartstream.ne.jp/tf/playlist.m3u8</playlist_create_url></url>
  </urls>`
  it('areafree=false は timefree=1/areafree=0 の /tf/ を選ぶ', () => {
    expect(pickTimefreeCreateUrl(xml, false)).toBe('https://tf-f-rpaa-radiko.smartstream.ne.jp/tf/playlist.m3u8')
  })
  it('areafree=true は timefree=1/areafree=1 の /tf/ を選ぶ', () => {
    expect(pickTimefreeCreateUrl(xml, true)).toBe('https://tf-c-rpaa-radiko.smartstream.ne.jp/tf/playlist.m3u8')
  })
  it('該当なしは null', () => {
    expect(pickTimefreeCreateUrl('<urls></urls>', false)).toBeNull()
  })
})

describe('buildChunkUrl', () => {
  it('type=c・番組開始固定・チャンクの seek/end_at/l を含む URL を作る', () => {
    const url = buildChunkUrl(
      'https://tf-f-rpaa-radiko.smartstream.ne.jp/tf/playlist.m3u8',
      'TBS',
      '20260711190000',
      { seekFt: '20260711190500', endFt: '20260711191000', length: 300 },
      'deadbeef',
    )
    const u = new URL(url)
    expect(u.searchParams.get('station_id')).toBe('TBS')
    expect(u.searchParams.get('ft')).toBe('20260711190000')
    expect(u.searchParams.get('start_at')).toBe('20260711190000')
    expect(u.searchParams.get('seek')).toBe('20260711190500')
    expect(u.searchParams.get('end_at')).toBe('20260711191000')
    expect(u.searchParams.get('to')).toBe('20260711191000')
    expect(u.searchParams.get('l')).toBe('300')
    expect(u.searchParams.get('type')).toBe('c')
    expect(u.searchParams.get('lsid')).toBe('deadbeef')
  })
})
