// この PC のブラウザからの操作だけを受け付けるための判定（画面に認証がないため）。

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export interface RequestOriginInfo {
  method: string
  host: string | null
  origin: string | null
  fetchSite: string | null
}

/**
 * 許可するなら true。
 * - Host が自分の PC 以外の名前なら拒否する（外部の名前を 127.0.0.1 に向けて操作する手口を防ぐ）。
 * - 書き込み（GET 以外）は、ブラウザで開いた別のサイトからのものを拒否する。
 *   Origin を付けないリクエスト（この PC のコマンドやスクリプト）は通す。
 */
export function isLocalRequest({ method, host, origin, fetchSite }: RequestOriginInfo): boolean {
  if (!host || !LOCAL_HOSTNAMES.has(host.replace(/:\d+$/, '').toLowerCase())) return false
  if (SAFE_METHODS.has(method.toUpperCase())) return true
  if (fetchSite === 'cross-site') return false
  if (origin === null) return true
  return origin === `http://${host}` || origin === `https://${host}`
}
