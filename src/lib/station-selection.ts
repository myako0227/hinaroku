/**
 * 画面で保存した対象局を決める。画面に出ていない局（今のプランでは聴けない局）は、利用者が外していないので残す。
 * 空は全局。画面に出ていた局をすべて外したときは、今までどおり全局にする。
 */
export function mergeStations(
  before: readonly string[],
  shown: readonly string[],
  checked: readonly string[],
): string[] {
  const visible = new Set(shown)
  const hidden = before.filter((id) => !visible.has(id))
  if (checked.length === 0 && hidden.length < before.length) return []
  return [...new Set([...hidden, ...checked])]
}
