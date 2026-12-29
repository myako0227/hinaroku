// 録音ファイルを、選んだフォルダにコピーする。元のファイルは残し、コピー先の同じ名前は上書きしない。

import { constants, existsSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { extname, join, parse, resolve } from 'node:path'

/** コピーできるファイル（実際にあるものだけ）。 */
export function copyableFiles(paths: readonly string[], exists: (path: string) => boolean = existsSync): string[] {
  return [...new Set(paths.filter(Boolean).map((p) => resolve(p)))].filter(exists)
}

/** コピー先のパス。同じ名前があれば `名前 (1).m4a` のように番号を付ける。 */
export function destinationPath(dir: string, source: string, exists: (path: string) => boolean = existsSync): string {
  const { name } = parse(source)
  const ext = extname(source)
  let candidate = join(dir, `${name}${ext}`)
  for (let n = 1; exists(candidate); n++) candidate = join(dir, `${name} (${n})${ext}`)
  return candidate
}

export async function copyFilesTo(dir: string, files: readonly string[]): Promise<void> {
  // 同じ名前のファイルを選んでも番号が重ならないように、1 件ずつコピーする。
  for (const file of files) await copyFile(file, destinationPath(dir, file), constants.COPYFILE_EXCL)
}
