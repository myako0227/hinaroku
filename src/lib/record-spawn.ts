// 予約 1 件の録音を、別プロセスで「今すぐ」始める（サーバー・バッチを長時間ふさがないため）。
// Windows の予約タスクが起動する record-one と同じ経路（非表示の wscript → run-record-one.cmd）を使う。
// record-one 側で予約を原子的に確保するので、同じ予約に対して二重に起動しても録音は 1 回だけ。

import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { logger } from './logger'

/**
 * 録音プロセスを起動する。起動が確定したら true、起動できなかったら false（Windows 以外も false）。
 * 起動の成否は非同期（'spawn' / 'error' イベント）で分かるので、どちらかが届くまで待つ。
 */
export function spawnRecordOne(id: number, cwd: string = process.cwd()): Promise<boolean> {
  if (process.platform !== 'win32') {
    logger.warn('録音の即時開始は Windows でのみ使えます')
    return Promise.resolve(false)
  }
  const vbs = join(cwd, 'scripts', 'run-hidden.vbs')
  const recCmd = join(cwd, 'scripts', 'run-record-one.cmd')
  // PATH に依存しないよう、Windows の System32 にある wscript.exe を絶対パスで指定する。
  const wscript = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wscript.exe')
  return new Promise((resolvePromise) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(wscript, ['//B', '//Nologo', vbs, recCmd, String(id)], {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
    } catch (error) {
      logger.error(`録音プロセスの起動に失敗 予約 ${id}`, error instanceof Error ? error.message : String(error))
      resolvePromise(false)
      return
    }
    child.once('spawn', () => {
      child.unref()
      logger.info(`録音を開始しました 予約 ${id}`)
      resolvePromise(true)
    })
    child.once('error', (error) => {
      logger.error(`録音プロセスの起動に失敗 予約 ${id}`, error.message)
      resolvePromise(false)
    })
  })
}
