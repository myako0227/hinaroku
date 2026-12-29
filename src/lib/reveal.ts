// 録音ファイルを、この PC のエクスプローラーで選択した状態にして開く。

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { logger } from './logger'

/** 開く対象に合わせた explorer.exe の引数。ファイルも保存先フォルダも無ければ null。 */
export function revealArgument(filePath: string, exists: (path: string) => boolean = existsSync): string | null {
  if (!filePath) return null
  const full = resolve(filePath)
  // Windows のパスに `"` は使えない。引数を組み立てるので、念のため弾く。
  if (full.includes('"')) return null
  if (exists(full)) return `/select,"${full}"`
  return exists(dirname(full)) ? `"${dirname(full)}"` : null
}

export function revealFile(filePath: string): void {
  const argument = process.platform === 'win32' ? revealArgument(filePath) : null
  if (!argument) return
  const explorer = join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe')
  // `/select,"…"` をそのまま渡すため、Node の引用符付けは使わない。
  const child = spawn(explorer, [argument], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
  child.once('error', (error) => logger.error('保存先を開けません', error.message))
  child.unref()
}
