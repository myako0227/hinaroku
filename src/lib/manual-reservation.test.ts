import { describe, expect, it, vi } from 'vitest'
import {
  addPodcast,
  enqueueDownload,
  fillPodcastNames,
  listRecordedPrograms,
  listReservations,
  markRecorded,
  openDb,
  isRecorded,
  hideCanceledReservations,
  hideRecordedHistory,
  upsertPrograms,
} from './db'
import { cancelProgramReservation, findReservation, requestReservation, startTimefreeSave } from './manual-reservation'

const input = {
  source: 'radiko' as const,
  stationId: 'TBS',
  stationName: 'TBSラジオ',
  areaId: 'JP13',
  programId: '1',
  title: '番組',
  ft: '20261227100000',
  toTime: '20261227110000',
  url: '',
  matchedKeyword: '(手動)',
  matchedField: 'manual' as const,
}

describe('manual reservation', () => {
  it('取り消した予約は、もう一度予約すると予約中に戻る', () => {
    const db = openDb(':memory:')
    requestReservation(db, input)
    expect(cancelProgramReservation(db, input)).not.toBeNull()
    expect(findReservation(db, input)?.status).toBe('canceled')
    requestReservation(db, input)
    expect(findReservation(db, input)?.status).toBe('pending')
  })

  it('放送済みの番組だけ、すぐに保存を始める', async () => {
    const db = openDb(':memory:')
    requestReservation(db, input)
    const start = vi.fn().mockResolvedValue(true)
    expect(await startTimefreeSave(db, input, { now: new Date(2026, 11, 27, 10, 30), start })).toBe(false)
    expect(await startTimefreeSave(db, input, { now: new Date(2026, 11, 27, 11, 1), start })).toBe(true)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('録音履歴に放送日時・放送局・出演者を残す', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [
      {
        source: 'radiko',
        stationId: 'TBS',
        stationName: 'TBSラジオ',
        areaId: 'JP13',
        programId: '1',
        ft: input.ft,
        to: input.toTime,
        durationSec: 3600,
        title: '番組',
        performersText: '出演者',
        description: '',
        info: '',
        performers: [],
        url: '',
      },
    ])
    markRecorded(db, {
      source: 'radiko',
      key: 'k',
      stationId: 'TBS',
      stationName: 'TBSラジオ',
      broadcastAt: input.ft,
      title: '番組',
      filePath: 'a.m4a',
    })
    expect(listRecordedPrograms(db)[0]).toMatchObject({
      broadcast_at: input.ft,
      station_name: 'TBSラジオ',
      performers: '出演者',
    })
  })

  it('表示名の無いポッドキャストの録音に、登録時の表示名を入れる', () => {
    const db = openDb(':memory:')
    const podcast = addPodcast(db, 'https://example.com/show', '表示名')
    enqueueDownload(db, 'podcast', '1件', { podcastId: podcast.id, guids: ['g1'] })
    markRecorded(db, { source: 'podcast', key: 'g1', stationId: 'feed', title: '回1', filePath: 'a.mp3' })
    markRecorded(db, { source: 'podcast', key: 'g2', stationId: 'feed', title: '回2', filePath: 'b.mp3' })
    fillPodcastNames(db)
    expect(listRecordedPrograms(db).map((r) => r.station_name)).toEqual(['表示名', '表示名'])
  })

  it('履歴の削除は一覧から消すだけで、再予約・再保存の防止は残る', () => {
    const db = openDb(':memory:')
    requestReservation(db, input)
    cancelProgramReservation(db, input)
    markRecorded(db, { source: 'radiko', key: 'k', stationId: 'TBS', title: '番組', filePath: 'a.m4a' })
    expect(hideCanceledReservations(db)).toBe(1)
    expect(hideRecordedHistory(db)).toBe(1)
    expect(listRecordedPrograms(db)).toEqual([])
    expect(isRecorded(db, 'radiko', 'k')).toBe(true)
    expect(listReservations(db).map((r) => [r.status, r.hidden])).toEqual([['canceled', 1]])
    requestReservation(db, input)
    expect(findReservation(db, input)).toMatchObject({ status: 'pending', hidden: 0 })
  })
})
