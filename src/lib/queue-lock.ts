// 順番待ちを処理するプロセスを 1 つに限るための目印。名前付きパイプは、持っているプロセスが
// 終了すると（強制終了でも）自動で解放されるので、古い目印が残らない。

import { createHash } from 'node:crypto'
import { connect, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** アプリのフォルダごとの名前（別のフォルダに置いたアプリとは干渉しない）。 */
export function queueLockPath(folder: string = process.cwd()): string {
  const name = `hinaroku-queue-${createHash('sha256').update(folder.toLowerCase()).digest('hex').slice(0, 16)}`
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`)
}

/** 目印を取る。他のプロセスが持っていれば null。 */
export function acquireQueueLock(path: string = queueLockPath()): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy())
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') resolve(null)
      else reject(error)
    })
    server.listen(path, () => resolve(server))
  })
}

export function releaseQueueLock(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

export function isQueueWorkerRunning(path: string = queueLockPath()): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}
