// 軽量ロガー。stdout/stderr に加え、環境変数 HINAROKU_LOG_FILE が設定されていれば
// そのファイルへも追記する。Task Scheduler 起動ではコンソールが無く stdout が消えるため、
// バッチの実行結果・失敗原因を後から追えるようファイル出力を用意する。
// （console.log は使わず process の stream に直接書く）

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

type Level = 'debug' | 'info' | 'warn' | 'error'

function serialize(meta: unknown): string {
  if (typeof meta === 'string') return meta
  try {
    return JSON.stringify(meta)
  } catch {
    return String(meta)
  }
}

let fileSinkFailed = false

/** HINAROKU_LOG_FILE が指定されていれば同ファイルへ1行追記する。失敗は1回だけ警告して以後黙る。 */
function writeToFile(line: string): void {
  const path = process.env.HINAROKU_LOG_FILE
  if (!path || fileSinkFailed) return
  try {
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, line + '\n')
  } catch (error) {
    fileSinkFailed = true
    // ファイル出力が壊れてもバッチは止めない。stderr にだけ理由を残す。
    process.stderr.write(
      `[${new Date().toISOString()}] WARN ログファイル書込に失敗（以後スキップ）: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    )
  }
}

function emit(level: Level, message: string, meta?: unknown): void {
  const head = `[${new Date().toISOString()}] ${level.toUpperCase()} ${message}`
  const line = meta === undefined ? head : `${head} ${serialize(meta)}`
  const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout
  stream.write(line + '\n')
  writeToFile(line)
}

export const logger = {
  debug: (message: string, meta?: unknown): void => emit('debug', message, meta),
  info: (message: string, meta?: unknown): void => emit('info', message, meta),
  warn: (message: string, meta?: unknown): void => emit('warn', message, meta),
  error: (message: string, meta?: unknown): void => emit('error', message, meta),
}
