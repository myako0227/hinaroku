import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { enqueueDownload, listDownloadQueue, openDb, requestCancelDownload, type DB } from './db'
import { acquireQueueLock, isQueueWorkerRunning, queueLockPath, releaseQueueLock } from './queue-lock'
import { runQueue } from './queue-worker'

let dir: string
let db: DB
let lockPath: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hinaroku-queue-'))
  db = openDb(join(dir, 'test.db'))
  lockPath = queueLockPath(dir)
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const statuses = (): string[] => listDownloadQueue(db).map((row) => row.status)

describe('runQueue', () => {
  it('待ちを順に録音し、処理中に追加された分も録音する', async () => {
    enqueueDownload(db, 'podcast', 'a', {})
    let calls = 0
    await runQueue(db, {
      lockPath,
      execute: async () => {
        if (++calls === 1) enqueueDownload(db, 'podcast', 'b', {})
        return 'ok'
      },
    })
    expect(statuses()).toEqual(['done', 'done'])
    expect(await isQueueWorkerRunning(lockPath)).toBe(false)
  })

  it('他のプロセスが処理中なら何もしない', async () => {
    enqueueDownload(db, 'podcast', 'a', {})
    const lock = await acquireQueueLock(lockPath)
    expect(await isQueueWorkerRunning(lockPath)).toBe(true)
    await runQueue(db, { lockPath, execute: async () => 'ok' })
    expect(statuses()).toEqual(['pending'])
    await releaseQueueLock(lock!)
  })

  it('キャンセルを頼まれた録音は中断して、キャンセルにする', async () => {
    const id = enqueueDownload(db, 'podcast', 'a', {})
    await runQueue(db, {
      lockPath,
      cancelPollMs: 5,
      execute: (_kind, _payload, ctx) =>
        new Promise((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('aborted')))
          requestCancelDownload(db, id)
        }),
    })
    expect(statuses()).toEqual(['canceled'])
  })
})
