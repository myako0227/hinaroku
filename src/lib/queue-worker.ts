// 順番待ち（聴き逃し・ポッドキャスト）を 1 件ずつ録音する。画面のサーバーとは別のプロセス
// （src/queue-run.ts）で動くので、画面を終了しても録音は続く。
// - 起動時: 前回 running のまま残った項目（強制終了で中断）を pending に戻して自動再開する。
// - 進捗: DB に間引いて書き込み、画面はポーリングで読む。
// - キャンセル: 画面が DB に書いた依頼を読んで、実行中の録音を中断する。

import {
  claimNextDownload,
  finishDownload,
  hasUnfinishedDownloads,
  isCancelRequested,
  resetInterruptedDownloads,
  updateDownloadProgress,
  type DB,
} from './db'
import { executeDownloadJob } from './download-jobs'
import { logger } from './logger'
import { acquireQueueLock, queueLockPath, releaseQueueLock } from './queue-lock'
import { isDownloadKind } from './queue-types'

/** 進捗の DB 書き込み間引き間隔（画面のポーリングは 1.5s 程度なのでこの粒度で十分）。 */
const PROGRESS_WRITE_MS = 700
const CANCEL_POLL_MS = 1000

export interface QueueRunOptions {
  execute?: typeof executeDownloadJob
  lockPath?: string
  cancelPollMs?: number
}

/** 待ちが無くなるまで録音する。他のプロセスが処理中なら、何もせずに戻る。 */
export async function runQueue(db: DB, options: QueueRunOptions = {}): Promise<void> {
  const { execute = executeDownloadJob, lockPath = queueLockPath(), cancelPollMs = CANCEL_POLL_MS } = options
  let first = true
  for (;;) {
    const lock = await acquireQueueLock(lockPath)
    if (!lock) return
    try {
      if (first) {
        const resumed = resetInterruptedDownloads(db)
        if (resumed > 0) logger.info('DLキュー: 中断されていた項目を再開します', { resumed })
        first = false
      }
      await drain(db, execute, cancelPollMs)
    } finally {
      await releaseQueueLock(lock)
    }
    // 終える直前に追加された項目（起動した側は、こちらが処理中と見て任せている）を拾う。
    if (!hasUnfinishedDownloads(db)) return
  }
}

async function drain(db: DB, execute: typeof executeDownloadJob, cancelPollMs: number): Promise<void> {
  for (;;) {
    const row = claimNextDownload(db)
    if (!row) return

    const ac = new AbortController()
    // キャンセルは画面のプロセスから DB で届く。
    const watch = setInterval(() => {
      try {
        if (isCancelRequested(db, row.id)) ac.abort()
      } catch {
        // 読めなければ次の回で読み直す。
      }
    }, cancelPollMs)
    let lastWrite = 0
    let warnedProgress = false
    const onProgress = (done: number, total: number): void => {
      const now = Date.now()
      if (now - lastWrite < PROGRESS_WRITE_MS && !(total > 0 && done >= total)) return
      lastWrite = now
      try {
        updateDownloadProgress(db, row.id, done, total)
      } catch (error) {
        // 進捗の書き込み失敗でダウンロード自体は止めない（診断用にジョブごと初回だけ警告を残す）
        if (!warnedProgress) {
          warnedProgress = true
          logger.warn(
            'DLキュー: 進捗の書き込みに失敗（ダウンロードは継続）',
            error instanceof Error ? error.message : String(error),
          )
        }
      }
    }

    try {
      if (!isDownloadKind(row.kind)) throw new Error(`未知のダウンロード種別です: ${row.kind}`)
      let payload: unknown = {}
      try {
        payload = JSON.parse(row.payload)
      } catch {
        throw new Error('録音の情報が壊れています。もう一度追加してください。')
      }
      const message = await execute(row.kind, payload, { db: db, onProgress, signal: ac.signal })
      finishDownload(db, row.id, 'done', message)
      logger.info('DLキュー: 完了', { id: row.id, kind: row.kind, label: row.label })
    } catch (error) {
      // キャンセルは、戻せるように失敗と分ける（message は戻し先の判定に使う）。
      const canceled = ac.signal.aborted
      const message = canceled ? 'running' : error instanceof Error ? error.message : String(error)
      try {
        finishDownload(db, row.id, canceled ? 'canceled' : 'error', message)
      } catch (finishError) {
        // ここで失敗すると行は running のまま残り、次の起動時に resetInterruptedDownloads が
        // pending に戻して再実行される（＝クラッシュ復元と同じ経路）。必ずログを残して診断できるようにする。
        logger.error(
          'DLキュー: 失敗結果の記録に失敗（次回起動時に再実行される可能性）',
          finishError instanceof Error ? finishError.message : String(finishError),
        )
      }
      logger.error('DLキュー: 失敗', { id: row.id, kind: row.kind, label: row.label, message })
    } finally {
      clearInterval(watch)
    }
  }
}
