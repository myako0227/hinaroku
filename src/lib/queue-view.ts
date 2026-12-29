// キュー項目を、録音履歴の 1 行目と同じ内容（表示名・番組タイトル）にして見せる。

/**
 * ポッドキャストは、登録時の表示名と回のタイトルを出す。
 * タイトルを持たない項目（以前に追加したもの）と他の種類は、追加時の名前のまま。
 */
export function queueHeading(
  item: { kind: string; label: string; payload: string },
  podcastName: (id: number) => string,
): { show: string; label: string } {
  if (item.kind !== 'podcast') return { show: '', label: item.label }
  let payload: { podcastId?: unknown; guids?: unknown; titles?: Record<string, unknown> }
  try {
    payload = JSON.parse(item.payload) as typeof payload
  } catch {
    return { show: '', label: item.label }
  }
  const guids = Array.isArray(payload?.guids) ? payload.guids.map(String) : []
  const titles = guids.map((g) => payload.titles?.[g]).filter((t): t is string => typeof t === 'string' && t !== '')
  return { show: podcastName(Number(payload?.podcastId)), label: titles.join('、') || item.label }
}
