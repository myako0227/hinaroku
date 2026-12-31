// プリセットのうち、画面（ブラウザ）でも使うもの。Node に依存させない。

/** ファイルの先頭に入れる項目。 */
export const PRESET_HEADER = { format: 'hinaroku-preset', version: 1 } as const

/** URL でない登録は、読み込みでファイル全体がはじかれるので、プリセットに入れない。 */
export const HTTP_URL = /^https?:\/\//i

/** 同じ番組として扱う登録を返す。URL が同じもの、無ければ表示名が同じもの。 */
export function findSamePodcast<T extends { url: string; name: string }>(
  registered: readonly T[],
  item: { url: string; name: string },
): T | undefined {
  return (
    registered.find((p) => p.url === item.url) ?? (item.name ? registered.find((p) => p.name === item.name) : undefined)
  )
}

/**
 * 読み込むファイルの大きさの上限。Server Action は本文が 1MB を超えると画面全体がエラーになるので、
 * 画面は送る前にこれで断る。
 */
export const MAX_FILE_BYTES = 900_000
