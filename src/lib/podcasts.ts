import { join } from 'node:path'
import { fetchJfnEpisodes, isJfnProgramUrl } from '../epg/jfn'
import { fetchPodcastEpisodes } from '../epg/podcast'
import { fetchRadikoPodcastEpisodes, radikoPodcastChannelId } from '../epg/radiko-podcast'
import { resolveFeedUrl } from './feed-resolve'
import { downloadPodcastEpisode, type DownloadEpisode, folderNameFor } from '../downloader'
import { existsSync } from 'node:fs'
import { deleteRecorded, getRecordedFile, markRecorded, programKey, type DB, type PodcastRow } from './db'
import type { PodcastFeed, Program } from './types'

// ポッドキャストのサービス層。URL で配信形態（radiko チャンネル / JFN Pods / 標準 RSS・Atom）を自動判別し、
// エピソード一覧の取得と、UI で選択されたエピソードの一括 DL を行う。バッチのキーワード照合とは無関係。

/** DB の購読行を EPG アダプタが受け取る PodcastFeed 形に変換する（id は URL 由来で導出させるため空）。 */
export function feedFromRow(row: PodcastRow): PodcastFeed {
  return { id: '', name: row.name, url: row.url }
}

/**
 * 番組のエピソード一覧を取得する。radiko チャンネル URL なら全話（gRPC-web）、それ以外は標準 RSS/Atom。
 * 標準側は取得前に URL を解決する（ニッポン放送 podcast.1242.com/<slug>/ 等の番組ページ → 公開 RSS）。
 * ネットワーク I/O を伴う。
 */
export async function fetchEpisodes(feed: PodcastFeed): Promise<Program[]> {
  if (radikoPodcastChannelId(feed.url)) return fetchRadikoPodcastEpisodes(feed)
  if (isJfnProgramUrl(feed.url)) return fetchJfnEpisodes(feed)
  const url = await resolveFeedUrl(feed.url)
  return fetchPodcastEpisodes({ ...feed, url })
}

export interface DownloadEpisodesResult {
  downloaded: number
  skipped: number
  failed: number
  /** 最初に失敗した回の理由 */
  reason?: string
}

/** 一括DLの進捗イベント（何件中何件目・現在の回のバイト進捗・確定ステータス）。 */
export interface PodcastDownloadEvent {
  /** 1 始まりの通し番号 */
  index: number
  /** 選択された総数 */
  total: number
  title: string
  /** 受信バイト（進捗中のみ） */
  done?: number
  /** 総バイト（Content-Length。不明は 0） */
  bytesTotal?: number
  /** 確定ステータス（その回の完了時） */
  status?: 'downloaded' | 'skipped' | 'failed'
}

export interface DownloadEpisodesDeps {
  /** テスト用にエピソード取得を差し替え可能に。 */
  fetchEpisodes?: (feed: PodcastFeed) => Promise<Program[]>
  /** テスト用に DL 実処理を差し替え可能に。 */
  download?: DownloadEpisode
}

/**
 * UI で選択されたエピソード（programId=GUID の集合）を output_dir へ一括 DL する。
 * URL は署名付き等で古くなり得るため、DL 時にフィードを取り直して guid で突き合わせる。
 * 既に recorded_programs にあり実ファイルも残っているものはスキップ（重複 DL しない）。dedup キーは programKey。
 * 「DL済だが実ファイルが消えている」回は再DL する（保存先フォルダの削除・移動で実体が失われた場合の復旧）。
 * onProgress があれば「何件中何件目・現在の回の受信バイト・確定ステータス」を通知する。
 */
export async function downloadEpisodes(
  db: DB,
  feed: PodcastFeed,
  guids: readonly string[],
  outputDir: string,
  deps: DownloadEpisodesDeps = {},
  onProgress?: (ev: PodcastDownloadEvent) => void,
  signal?: AbortSignal,
): Promise<DownloadEpisodesResult> {
  const fetchFn = deps.fetchEpisodes ?? fetchEpisodes
  const download = deps.download ?? downloadPodcastEpisode
  const wanted = new Set(guids)

  // 選択キーは programKey（podcast=GUID優先→url→局:開始）で突き合わせる。GUID を持たない RSS では
  // programId が空になり得るため、programId 直比較だと空GUID同士が全一致して未選択回まで DL されてしまう。
  const episodes = (await fetchFn(feed)).filter((p) => wanted.has(programKey(p)))
  const result: DownloadEpisodesResult = { downloaded: 0, skipped: 0, failed: 0 }
  const total = episodes.length

  let index = 0
  for (const p of episodes) {
    if (signal?.aborted) break
    index++
    const key = programKey(p)
    // recorded_programs にあっても実ファイルが無ければ再DL 対象にする（フォルダ削除等での実体消失を復旧）。
    const recordedPath = getRecordedFile(db, 'podcast', key)
    const alreadyHave = recordedPath != null && recordedPath !== '' && existsSync(recordedPath)
    if (alreadyHave || !p.url) {
      result.skipped++
      onProgress?.({ index, total, title: p.title, status: 'skipped' })
      continue
    }
    try {
      const filePath = await download({
        url: p.url,
        // 番組名のフォルダに分けて保存する。
        outputDir: join(outputDir, folderNameFor(p.stationName, p.stationId)),
        feedId: p.stationId,
        programTitle: p.stationName,
        ft: p.ft,
        title: p.title,
        onProgress: (done, bytesTotal) => onProgress?.({ index, total, title: p.title, done, bytesTotal }),
        signal,
      })
      // DL 成功後にのみ古い記録を差し替える（markRecorded は ON CONFLICT DO NOTHING のため、先に消す）。
      // DL 失敗時は下の catch に落ち、実体が消えた古い「DL済」記録はそのまま保持される（記録を失わない）。
      // deleteRecorded→markRecorded の間に await は無く、better-sqlite3 は同期のため原子的に差し替わる。
      if (recordedPath != null) deleteRecorded(db, 'podcast', key)
      markRecorded(db, {
        source: 'podcast',
        key,
        stationId: p.stationId,
        // 登録時の表示名と配信日時を、録音履歴に出す。
        stationName: feed.name,
        broadcastAt: p.ft,
        performers: '',
        title: p.title,
        filePath,
      })
      result.downloaded++
      onProgress?.({ index, total, title: p.title, status: 'downloaded' })
    } catch (error) {
      result.failed++
      result.reason ??= error instanceof Error ? error.message : String(error)
      onProgress?.({ index, total, title: p.title, status: 'failed' })
    }
  }
  return result
}
