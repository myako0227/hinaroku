import type { PodcastFeed, Program } from '../lib/types'
import { htmlToText } from '../lib/text'
import { dateToStamp } from './podcast'
import { fetchAllRadikoAnnexEpisodes, type AnnexEpisode } from '../lib/radiko-annex'

// radiko ポッドキャスト（TOKYO FM 等が radiko で配信するポッドキャスト）対応。
// これらは標準 RSS を公開しないが、内部 gRPC-web API（src/lib/radiko-annex.ts）から
// 過去回を含む全エピソードをカーソル取得できる。音声は公開 mp3（audio.sonicbowl.cloud）で認証不要・直 DL 可能。

const CHANNEL_URL_RE = /radiko\.jp\/podcast\/channels\/([0-9a-fA-F-]{8,})/

/** URL が radiko ポッドキャストのチャンネル URL なら channelId を返す（違えば null）。 */
export function radikoPodcastChannelId(url: string): string | null {
  const m = CHANNEL_URL_RE.exec(url)
  return m ? m[1] : null
}

/** annex API のエピソードを共通 Program に変換する（純関数）。 */
export function annexEpisodeToProgram(ep: AnnexEpisode, feed: PodcastFeed, channelId: string): Program {
  const stationId = feed.id || channelId || 'radiko-podcast'
  return {
    source: 'podcast',
    stationId,
    stationName: feed.name || ep.channelTitle || stationId,
    areaId: '',
    programId: ep.id,
    ft: ep.startSeconds > 0 ? dateToStamp(new Date(ep.startSeconds * 1000)) : '',
    to: '',
    durationSec: ep.durationSec,
    title: ep.title,
    performersText: ep.author,
    description: htmlToText(ep.description),
    info: '',
    performers: [],
    url: ep.url || undefined,
  }
}

/**
 * radiko ポッドキャストのチャンネル URL から全エピソードを取得して Program[] を返す。
 * ネットワーク I/O（gRPC-web）を伴う。URL がチャンネル形式でなければ空配列。
 */
export async function fetchRadikoPodcastEpisodes(feed: PodcastFeed): Promise<Program[]> {
  const channelId = radikoPodcastChannelId(feed.url)
  if (!channelId) return []
  const episodes = await fetchAllRadikoAnnexEpisodes(channelId)
  return episodes.map((ep) => annexEpisodeToProgram(ep, feed, channelId))
}
