import { logger } from './logger'

// ntfy.sh への通知（任意）。config.notify.ntfy_topic が空なら何もしない。
// 個人利用・ローカル完結ツールなので既定サーバは ntfy.sh。自ホスト時は HINAROKU_NTFY_SERVER で上書き可。

const DEFAULT_NTFY_SERVER = 'https://ntfy.sh'

export interface NotifyOptions {
  /** 通知先トピック（config.notify.ntfy_topic）。空なら通知しない。 */
  topic: string
  title?: string
  /** ntfy の優先度（1=min 〜 5=max）。既定は既定値に委ねる。 */
  priority?: number
  /** 通知タグ（絵文字ショートコード等） */
  tags?: readonly string[]
}

/** HTTP ヘッダーには日本語をそのまま入れられないので、ntfy が読める RFC 2047 の形にする。 */
export function headerValue(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
}

/**
 * ntfy にメッセージを送る。topic が空なら送信せず false を返す。
 * 通知失敗は録音バッチ本体を止めないよう、例外を投げず warn ログのみ残す。
 */
export async function notify(message: string, opts: NotifyOptions): Promise<boolean> {
  const topic = opts.topic.trim()
  if (!topic) return false

  const server = (process.env.HINAROKU_NTFY_SERVER ?? DEFAULT_NTFY_SERVER).replace(/\/+$/, '')
  const headers: Record<string, string> = {}
  if (opts.title) headers['X-Title'] = headerValue(opts.title)
  if (opts.priority !== undefined) headers['X-Priority'] = String(opts.priority)
  if (opts.tags && opts.tags.length > 0) headers['X-Tags'] = opts.tags.join(',')

  try {
    const res = await fetch(`${server}/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers,
      body: message,
    })
    if (!res.ok) {
      logger.warn(`ntfy 通知に失敗: ${res.status} ${res.statusText}`)
      return false
    }
    return true
  } catch (error) {
    logger.warn('ntfy 通知に失敗', error instanceof Error ? error.message : String(error))
    return false
  }
}

/** 録音結果サマリを人間可読の1メッセージに整形する（純関数。テスト可）。 */
export function formatRecordingSummary(r: {
  recorded: number
  failed: number
  skipped: number
  pending: number
}): string {
  return `録音 ${r.recorded}件 / 失敗 ${r.failed}件 / スキップ ${r.skipped}件 / 保留 ${r.pending}件`
}
