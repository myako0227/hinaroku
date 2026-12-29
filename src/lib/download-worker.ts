// ダウンロードキューの常駐ワーカー。キューの項目を 1 件ずつ逐次実行する。
// - 起動時: 前回 running のまま残った項目（サーバ強制終了で中断）を pending に戻して自動再開する。
// - 進捗: DB に間引いて書き込み、UI（/queue）はポーリングで読む。
// - 中断: /queue の中断ボタン → abortRunningDownload → 実行中ジョブの AbortController を abort。
// dev の HMR で instrumentation が再評価されても二重起動しないよう globalThis でガードする。

import { claimNextDownload, finishDownload, resetInterruptedDownloads, updateDownloadProgress } from './db'
import { executeDownloadJob } from './download-jobs'
import { logger } from './logger'
import { isDownloadKind } from './queue-types'
import { getDb } from './server-db'

interface WorkerState {
  /** 実行中の項目（中断用）。アイドル時は null。 */
  current: { id: number; ac: AbortController } | null
}

// 注意: このガードは「同一プロセス内」の多重起動（HMR）だけを防ぐ。同じ DB を複数のサーバプロセス
// （例: 常用 4939 と検証 4210）で同時に開くと双方にワーカーが立ち、起動時の resetInterruptedDownloads が
// 他方の実行中ジョブを pending に戻して二重実行になり得る。常用は 1 プロセスに限る（検証サーバは使い終わったら停止）。
const globalForWorker = globalThis as unknown as {
  __hinarokuDownloadWorker?: WorkerState
}

/** キューが空のときの巡回間隔。enqueue 側で待たされても最大この時間で拾う。 */
const IDLE_POLL_MS = 2000
/** 進捗の DB 書き込み間引き間隔（UI ポーリングは 1.5s 程度なのでこの粒度で十分）。 */
const PROGRESS_WRITE_MS = 700

/** ワーカーを起動する（既に起動済みなら何もしない）。instrumentation と各キュー API から呼ばれる。 */
export function ensureDownloadWorker(): void {
  if (globalForWorker.__hinarokuDownloadWorker) return
  // 前回の異常終了で running のまま残った項目を pending に戻して再開する。
  try {
    const resumed = resetInterruptedDownloads(getDb())
    if (resumed > 0) logger.info('DLキュー: 中断されていた項目を再開します', { resumed })
  } catch (error) {
    logger.error('DLキュー: 中断項目の復元に失敗', error instanceof Error ? error.message : String(error))
  }
  const state: WorkerState = { current: null }
  globalForWorker.__hinarokuDownloadWorker = state
  void superviseLoop(state)
  logger.info('DLキュー ワーカーを起動しました')
}

/**
 * runLoop の番人。runLoop は正常時は無限ループで返らないため、ここに来る＝予期しない例外で
 * ループが死んだということ。黙って止まる（キューが永遠に pending のまま詰まる）ことを防ぐため、
 * ログを残して 5 秒後に再起動する。
 */
async function superviseLoop(state: WorkerState): Promise<void> {
  for (;;) {
    try {
      await runLoop(state)
    } catch (error) {
      logger.error(
        'DLキュー ワーカーが予期せず停止しました（5秒後に再起動します）',
        error instanceof Error ? error.message : String(error),
      )
      state.current = null
      await sleep(5000)
    }
  }
}

/** 実行中の項目を中断する（/queue の中断ボタン）。対象が実行中でなければ false。 */
export function abortRunningDownload(id: number): boolean {
  const current = globalForWorker.__hinarokuDownloadWorker?.current
  if (current && current.id === id) {
    current.ac.abort()
    return true
  }
  return false
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function runLoop(state: WorkerState): Promise<void> {
  for (;;) {
    let row: ReturnType<typeof claimNextDownload> = null
    try {
      row = claimNextDownload(getDb())
    } catch (error) {
      logger.error('DLキュー: 取り出しに失敗', error instanceof Error ? error.message : String(error))
      await sleep(IDLE_POLL_MS * 5) // DB 障害時にログを毎 2 秒吐き続けないよう長めに待つ
      continue
    }
    if (!row) {
      await sleep(IDLE_POLL_MS)
      continue
    }

    const ac = new AbortController()
    state.current = { id: row.id, ac }
    let lastWrite = 0
    let warnedProgress = false
    const onProgress = (done: number, total: number): void => {
      const now = Date.now()
      if (now - lastWrite < PROGRESS_WRITE_MS && !(total > 0 && done >= total)) return
      lastWrite = now
      try {
        updateDownloadProgress(getDb(), row.id, done, total)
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
      const message = await executeDownloadJob(row.kind, payload, { db: getDb(), onProgress, signal: ac.signal })
      finishDownload(getDb(), row.id, 'done', message)
      logger.info('DLキュー: 完了', { id: row.id, kind: row.kind, label: row.label })
    } catch (error) {
      // キャンセルは、戻せるように失敗と分ける（message は戻し先の判定に使う）。
      const canceled = ac.signal.aborted
      const message = canceled ? 'running' : error instanceof Error ? error.message : String(error)
      try {
        finishDownload(getDb(), row.id, canceled ? 'canceled' : 'error', message)
      } catch (finishError) {
        // ここで失敗すると行は running のまま残り、次回サーバ起動時に resetInterruptedDownloads が
        // pending に戻して再実行される（＝クラッシュ復元と同じ経路）。必ずログを残して診断できるようにする。
        logger.error(
          'DLキュー: 失敗結果の記録に失敗（次回起動時に再実行される可能性）',
          finishError instanceof Error ? finishError.message : String(finishError),
        )
      }
      logger.error('DLキュー: 失敗', { id: row.id, kind: row.kind, label: row.label, message })
    } finally {
      state.current = null
    }
  }
}
