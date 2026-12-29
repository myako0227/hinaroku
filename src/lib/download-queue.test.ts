import { describe, expect, it } from 'vitest'
import {
  cancelPendingDownload,
  clearCanceledDownloads,
  claimNextDownload,
  clearCompletedDownloads,
  clearFailedDownloads,
  enqueueDownload,
  finishDownload,
  listDownloadQueue,
  openDb,
  resetInterruptedDownloads,
  retryAllFailedDownloads,
  restoreDownload,
  retryDownload,
  updateDownloadProgress,
} from './db'

describe('download_queue（サーバ側永続DLキュー）', () => {
  it('グリーンのみ削除は完了だけ消し、失敗・待機・実行中を残す', () => {
    const db = openDb(':memory:')
    const done = enqueueDownload(db, 'podcast', '保存済', {})
    const error = enqueueDownload(db, 'podcast', '失効・未保存', {})
    const running = enqueueDownload(db, 'podcast', '実行中', {})
    const pending = enqueueDownload(db, 'podcast', '待機', {})
    const other = enqueueDownload(db, 'nhk-ondemand', '別種別の完了', {})
    finishDownload(db, done, 'done', 'ファイル保存済です')
    finishDownload(db, error, 'error', '署名付きURLが失効しました')
    expect(claimNextDownload(db)?.id).toBe(running)
    finishDownload(db, other, 'done', '保存しました')

    expect(clearCompletedDownloads(db)).toBe(2)
    expect(listDownloadQueue(db).map((r) => r.id)).toEqual([pending, running, error])
    expect(clearCompletedDownloads(db)).toBe(0)
    expect(listDownloadQueue(db).find((r) => r.id === error)?.status).toBe('error')
    db.close()
  })
  it('enqueue → claim で古い順に原子的に取り出し、二重取得しない', () => {
    const db = openDb(':memory:')
    const id1 = enqueueDownload(db, 'nhk-ondemand', '1本目', { url: 'https://a/master.m3u8' })
    const id2 = enqueueDownload(db, 'podcast', '2本目', { podcastId: 1, guids: ['g'] })

    const first = claimNextDownload(db)
    expect(first?.id).toBe(id1)
    expect(first?.status).toBe('running')
    expect(JSON.parse(first!.payload)).toEqual({ url: 'https://a/master.m3u8' })

    const second = claimNextDownload(db)
    expect(second?.id).toBe(id2)
    // pending が尽きたら null（running を再取得しない）
    expect(claimNextDownload(db)).toBeNull()
  })

  it('進捗と完了/失敗を記録できる', () => {
    const db = openDb(':memory:')
    const id = enqueueDownload(db, 'podcast', 'ep', { podcastId: 1, guids: ['g'] })
    claimNextDownload(db)
    updateDownloadProgress(db, id, 3, 10)
    finishDownload(db, id, 'done', '保存しました')

    const row = listDownloadQueue(db).find((r) => r.id === id)!
    expect(row.done).toBe(3)
    expect(row.total).toBe(10)
    expect(row.status).toBe('done')
    expect(row.message).toBe('保存しました')
  })

  it('サーバ強制終了で running のまま残った項目を pending に戻して再開できる（クラッシュ復元）', () => {
    const db = openDb(':memory:')
    const id = enqueueDownload(db, 'podcast', '中断されるやつ', { podcastId: 1, guids: ['g'] })
    claimNextDownload(db) // running のままプロセスが落ちた想定
    expect(resetInterruptedDownloads(db)).toBe(1)

    const row = listDownloadQueue(db).find((r) => r.id === id)!
    expect(row.status).toBe('pending')
    // 復元後は再度 claim できる
    expect(claimNextDownload(db)?.id).toBe(id)
  })

  it('失敗の再試行（個別・一括）と、pending の取消・完了/失敗の掃除', () => {
    const db = openDb(':memory:')
    const e1 = enqueueDownload(db, 'nhk-ondemand', 'err1', {})
    const e2 = enqueueDownload(db, 'nhk-ondemand', 'err2', {})
    const pend = enqueueDownload(db, 'nhk-ondemand', 'pend', {})
    claimNextDownload(db)
    finishDownload(db, e1, 'error', '失敗1')
    claimNextDownload(db)
    finishDownload(db, e2, 'error', '失敗2')

    // 個別再試行は error のみ対象（pending には効かない）
    expect(retryDownload(db, e1)).toBe(1)
    expect(retryDownload(db, pend)).toBe(0)
    // 一括再試行は残りの error を戻す
    expect(retryAllFailedDownloads(db)).toBe(1)

    // pending の取消は canceled にして残し、戻せる。running/done には効かない
    expect(cancelPendingDownload(db, pend)).toBe(1)
    expect(listDownloadQueue(db).find((r) => r.id === pend)?.status).toBe('canceled')
    expect(restoreDownload(db, pend)).toBe(1)
    expect(listDownloadQueue(db).find((r) => r.id === pend)?.status).toBe('pending')

    // キャンセルの掃除は、キャンセルした項目だけを消す
    expect(cancelPendingDownload(db, pend)).toBe(1)
    expect(clearCanceledDownloads(db)).toBe(1)
    expect(restoreDownload(db, pend)).toBe(0)

    // 失敗の掃除は、失敗だけを消す
    const failed = claimNextDownload(db)!
    finishDownload(db, failed.id, 'error', 'ng')
    expect(clearFailedDownloads(db)).toBe(1)
    expect(clearFailedDownloads(db)).toBe(0)
  })
})
