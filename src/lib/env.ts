import { existsSync } from 'node:fs'

/**
 * .env / .env.local を process.env に読み込む。
 * Next.js は自動でこれらを読むが、tsx/Node で直接起動するバッチ（src/batch.ts）では
 * 手動ロードが必要。.env.local が後勝ちになるよう .env → .env.local の順で読む。
 * env が無くても動く設計のため、失敗は無視する。
 */
export function loadDotenv(): void {
  for (const file of ['.env', '.env.local']) {
    if (!existsSync(file)) continue
    try {
      process.loadEnvFile(file)
    } catch {
      // 読み込み失敗は無視
    }
  }
}
