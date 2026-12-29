// ffmpeg は利用者が入れているものを優先し、無ければ setup.bat がこのフォルダに置いたもの（.runtime）を使う。

import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'

export const bundledFfmpegPath = (root: string = process.cwd()): string =>
  resolve(root, '.runtime', 'ffmpeg', 'bin', 'ffmpeg.exe')

export function resolveFfmpegPath(
  configured: string,
  env: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = existsSync,
): string {
  if (configured !== 'ffmpeg') return configured
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  if (dirs.some((dir) => exists(join(dir, 'ffmpeg.exe')))) return configured
  const bundled = bundledFfmpegPath()
  return exists(bundled) ? bundled : configured
}
