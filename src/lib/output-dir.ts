// 保存先フォルダを、初めて使うときに用意する。

import { mkdirSync } from 'node:fs'
import { getOutputDir, type DB } from './db'

/** 保存先を画面で設定していなければ、初期値（このアプリの recordings）を作る。 */
export function ensureDefaultOutputDir(
  db: DB,
  fallback: string,
  mkdir: (dir: string) => void = (dir) => void mkdirSync(dir, { recursive: true }),
): void {
  // 画面で設定した保存先は、外したドライブなどを勝手に作らないように、そのままにする。
  if (getOutputDir(db, fallback) === fallback) mkdir(fallback)
}
