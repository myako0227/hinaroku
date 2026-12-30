// ダウンロードキューの共有型（クライアント/サーバ両方から import する。Node 依存を置かないこと）。
// キューの実体は SQLite の download_queue テーブル（db.ts）で、別プロセスの処理（queue-worker.ts）が
// 1 件ずつ逐次処理する。ブラウザは /queue で進捗を見るだけ。

/** ダウンロードの種類（= 実行ロジックの分岐キー。download-jobs.ts の executeDownloadJob と対応）。 */
export type DownloadKind = 'nhk-ondemand' | 'podcast'

/** ポッドキャストの進捗で、1 話を表す値（done / total はこの倍数で数える）。 */
export const PODCAST_PROGRESS_UNIT = 100

export const DOWNLOAD_KINDS: readonly DownloadKind[] = ['nhk-ondemand', 'podcast']

export function isDownloadKind(v: unknown): v is DownloadKind {
  return typeof v === 'string' && (DOWNLOAD_KINDS as readonly string[]).includes(v)
}

/** /queue の一覧に出す種類バッジの表示名。 */
export const DOWNLOAD_KIND_LABELS: Record<DownloadKind, string> = {
  'nhk-ondemand': 'らじる聴き逃し',
  podcast: 'ポッドキャスト',
}

/**
 * キュー項目の状態。
 * pending: 待機（ワーカーが順に拾う）/ running: 実行中 / done: 完了 / error: 失敗（再試行可）。
 * サーバが実行中に落ちた running は、次回ワーカー起動時に pending へ戻して再開する。
 */
/** 回ごとの状態。queued は queue-dedupe のキー、他は録音済の回のキー。 */
export interface DownloadState {
  queued: string[]
  podcast: string[]
  'nhk-ondemand': string[]
}

export type DownloadStatus = 'pending' | 'running' | 'done' | 'error' | 'canceled'

/** /api/queue が返す 1 項目（UI 表示用）。payload は含めない（内部実行用のため）。 */
export interface QueueItemView {
  id: number
  kind: DownloadKind
  label: string
  /** ポッドキャストの登録時の表示名（他の種類は空） */
  show: string
  status: DownloadStatus
  done: number
  total: number
  message: string
  createdAt: string
  updatedAt: string
}

/** enqueue API（POST /api/queue）の 1 項目。 */
export interface EnqueueItem {
  kind: DownloadKind
  /** /queue に表示する名前（番組名・回名など） */
  label: string
  /** 実行に必要な入力（kind ごとに形が違う。download-jobs.ts が解釈する） */
  payload: unknown
}
