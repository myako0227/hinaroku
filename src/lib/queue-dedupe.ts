import type { EnqueueItem } from './queue-types'

/** 待機中・実行中の項目と重なる追加を除くための判定（純関数）。 */

function record(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
}

function guidsOf(payload: unknown): string[] {
  const { guids } = record(payload)
  return Array.isArray(guids) ? guids.map(String) : []
}

function keysOf(item: Pick<EnqueueItem, 'kind' | 'payload'>): string[] {
  const p = record(item.payload)
  if (item.kind === 'podcast') return guidsOf(p).map((guid) => `podcast|${Number(p.podcastId)}|${guid}`)
  return p.episodeId ? [`${item.kind}|${String(p.episodeId)}`] : []
}

export function queuedKeys(items: readonly Pick<EnqueueItem, 'kind' | 'payload'>[]): Set<string> {
  return new Set(items.flatMap(keysOf))
}

/** 追加済みの分を除いた項目。追加するものが残らなければ null。 */
export function withoutQueued(item: EnqueueItem, queued: ReadonlySet<string>): EnqueueItem | null {
  const keys = keysOf(item)
  if (!keys.some((k) => queued.has(k))) return item
  if (item.kind !== 'podcast') return null
  const guids = guidsOf(item.payload).filter((_, i) => !queued.has(keys[i]))
  if (guids.length === 0) return null
  return { ...item, label: `選択エピソード ${guids.length}件`, payload: { ...record(item.payload), guids } }
}
