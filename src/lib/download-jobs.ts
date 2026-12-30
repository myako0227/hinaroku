// ダウンロードキューの 1 項目を実行する dispatcher。順番待ちの処理（queue-worker.ts）から呼ばれる。
// HTTP リクエストに紐づかないため、ページ遷移・タブを閉じる・クライアント切断ではダウンロードは止まらない。
// 成功時は /queue に表示する完了メッセージを返し、失敗時は理由を Error で投げる（ワーカーが error として記録）。

import { join } from 'node:path'
import { clipToPath, folderNameFor } from '../downloader'
import { downloadAesHls } from './hls-aes'
import { downloadEpisodes, feedFromRow, type PodcastDownloadEvent } from './podcasts'
import { getOutputDir, getPodcast, markRecorded, OUTPUT_SUBDIRS, type DB } from './db'
import { loadConfig, type Config } from './config'
import { failureReason } from './failure-reason'
import { logger } from './logger'
import { PODCAST_PROGRESS_UNIT, type DownloadKind } from './queue-types'

export interface JobContext {
  db: DB
  /** 進捗通知（done/total。意味は kind による: 秒・セグメント・エピソード数）。 */
  onProgress: (done: number, total: number) => void
  /** キャンセル（/queue の中断ボタン・ワーカー停止）で abort される。 */
  signal: AbortSignal
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function requireConfig(): Config {
  try {
    return loadConfig()
  } catch {
    throw new Error('config.yaml が読めません（output_dir 未設定）。')
  }
}

function savedMessage(filePath: string, isVideo: boolean): string {
  return `録音しました（${isVideo ? '動画 .mp4' : '音声 .m4a'}）: ${filePath}`
}

/** ファイル名に使えない文字を除去して短く切る。 */
function sanitize(name: string, fallback: string): string {
  const s = name
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return s || fallback
}

async function runNhkOndemand(payload: Record<string, unknown>, ctx: JobContext): Promise<string> {
  const streamUrl = str(payload.streamUrl)
  const title = str(payload.title)
  const episodeId = str(payload.episodeId)
  if (!streamUrl || !episodeId) throw new Error('不正なリクエストです（streamUrl / episodeId）。')
  const config = requireConfig()
  // 番組名のフォルダに分けて保存する。
  const outputDir = join(
    getOutputDir(ctx.db, config.output_dir, OUTPUT_SUBDIRS.nhkOndemand),
    folderNameFor(str(payload.seriesTitle) || title, 'nhk-ondemand'),
  )
  const result = await downloadAesHls({
    masterUrl: streamUrl,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      Referer: 'https://www.nhk.or.jp/radio/ondemand/',
    },
    ffmpegPath: config.tools.ffmpeg_path,
    outputDir,
    name: clipToPath(outputDir, sanitize(title, 'nhk-ondemand')),
    onProgress: ctx.onProgress,
    signal: ctx.signal,
  })
  markRecorded(ctx.db, {
    source: 'nhk-ondemand',
    key: episodeId,
    stationId: '',
    stationName: str(payload.stationName),
    broadcastAt: str(payload.broadcastAt),
    performers: '',
    title,
    filePath: result.filePath,
  })
  return savedMessage(result.filePath, false)
}

/** ポッドキャストの進捗。1 話を PODCAST_PROGRESS_UNIT として、受信した割合も数える。 */
export function podcastProgress(ev: PodcastDownloadEvent): { done: number; total: number } {
  const received = ev.bytesTotal ? Math.min(1, (ev.done ?? 0) / ev.bytesTotal) : 0
  const episodes = ev.status ? ev.index : ev.index - 1 + received
  return { done: Math.floor(episodes * PODCAST_PROGRESS_UNIT), total: ev.total * PODCAST_PROGRESS_UNIT }
}

async function runPodcast(payload: Record<string, unknown>, ctx: JobContext): Promise<string> {
  const podcastId = Number(payload.podcastId)
  const guids = Array.isArray(payload.guids) ? payload.guids.map((g) => String(g)) : []
  if (guids.length === 0) throw new Error('エピソードを選択してください。')
  const row = getPodcast(ctx.db, podcastId)
  if (!row) throw new Error('番組が見つかりません。')
  const config = requireConfig()
  const result = await downloadEpisodes(
    ctx.db,
    feedFromRow(row),
    guids,
    getOutputDir(ctx.db, config.output_dir, OUTPUT_SUBDIRS.podcast),
    {},
    (ev) => {
      const { done, total } = podcastProgress(ev)
      ctx.onProgress(done, total)
    },
    ctx.signal,
  )
  // キャンセルで残りがあるときは、完了にしない。
  if (ctx.signal.aborted && result.downloaded + result.skipped < guids.length) throw new Error('キャンセルしました。')
  const message = `録音完了: 成功 ${result.downloaded} / スキップ ${result.skipped} / 失敗 ${result.failed}`
  // 1話でも失敗があれば error にして /queue から再試行できるようにする
  // （skipped=DL済みの重複回避なので、再試行しても既取得分は二重DLされない）。
  if (result.failed > 0) {
    // 画面には理由だけを出す。元の例外の文はログに残す。
    logger.warn('ポッドキャストの録音に失敗', result.reason ?? '')
    throw new Error(failureReason(result.reason ?? '', true))
  }
  return message
}

/** キュー 1 項目を実行し、/queue に出す完了メッセージを返す。失敗は Error（ワーカーが error として記録）。 */
export async function executeDownloadJob(kind: DownloadKind, payload: unknown, ctx: JobContext): Promise<string> {
  const p = asRecord(payload)
  switch (kind) {
    case 'nhk-ondemand':
      return runNhkOndemand(p, ctx)
    case 'podcast':
      return runPodcast(p, ctx)
  }
}
