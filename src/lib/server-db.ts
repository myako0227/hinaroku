import { openDb, type DB } from './db'

// Next サーバ（Server Component / Server Action）用の SQLite 接続シングルトン。
// 開発サーバの HMR でモジュールが再評価されても接続を使い回せるよう globalThis にキャッシュし、
// リクエストごとの再オープン・リークを防ぐ。better-sqlite3 は Node ネイティブモジュールのため
// サーバでのみ import すること（next.config.ts の serverExternalPackages で外部化済み）。
const globalForDb = globalThis as unknown as { __hinarokuDb?: DB }

export function getDb(): DB {
  if (!globalForDb.__hinarokuDb) {
    globalForDb.__hinarokuDb = openDb()
  }
  return globalForDb.__hinarokuDb
}
