const LOGIN_URL = 'https://radiko.jp/v4/api/member/login'

export interface RadikoLogin {
  areaFree: boolean
}

/** ログイン応答を読む。セッションがなければ null（ログインできていない）。 */
export function parseRadikoLogin(body: string): RadikoLogin | null {
  try {
    const json = JSON.parse(body) as Record<string, unknown>
    if (!json.radiko_session) return null
    // 応答で契約プランが分かるのはエリアフリーの有無だけ（タイムフリー30 の有無は利用者が選ぶ）。
    return { areaFree: String(json.areafree) === '1' }
  } catch {
    return null
  }
}

/** メールアドレスとパスワードを確かめる。誤りは null、radiko に接続できないときは例外。 */
export async function checkRadikoLogin(mail: string, password: string): Promise<RadikoLogin | null> {
  const res = await fetch(LOGIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ mail, pass: password }).toString(),
    signal: AbortSignal.timeout(15_000),
  })
  if (res.status >= 500) throw new Error(`radiko のログイン確認に失敗: ${res.status}`)
  return parseRadikoLogin(await res.text())
}
