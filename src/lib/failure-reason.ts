// 録音に失敗した例外を、画面に出す短い理由にする。

/** ffmpeg が HTTP の拒否で終了したときの終了コード（Windows では符号なし 32 ビットで返る）。 */
const FFMPEG_HTTP_403 = '3436169992'
const FFMPEG_HTTP_404 = '3419392776'

/** 原因が分からないとき。例外の文は画面に出さず、詳細はログで見る。 */
const UNKNOWN = '録音に失敗しました'
export const INTERRUPTED = '録音が途中で止まりました。再試行してください'

export function failureReason(error: unknown, areaFree: boolean): string {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof Error && error.name === 'RadikoTimefreeUnavailableError')
    return 'この放送局は、タイムフリーに対応していません'
  if (message.includes(`code=${FFMPEG_HTTP_403}`))
    return areaFree
      ? '録音できませんでした。radiko の契約内容と配信期限を確認してください'
      : '録音できませんでした。地域外の放送局の録音には、エリアフリープランかダブルプランの契約が必要です'
  if (message.includes(`code=${FFMPEG_HTTP_404}`)) return '配信が終了しているため、録音できません'
  if (message.includes('ログインに失敗'))
    return 'radiko にログインできませんでした。設定画面でメールアドレスとパスワードを確認してください'
  if (/radiko auth\d/.test(message)) return 'radiko に接続できませんでした。時間をおいて再試行してください'
  if (/spawn .*ENOENT/.test(message)) return 'ffmpeg が見つかりません。start.bat から起動し直してください'
  if (message.includes('ENOSPC')) return '保存先の空き容量が足りません'
  if (/EACCES|EPERM/.test(message)) return '保存先フォルダに書き込めません。設定画面で保存先を確認してください'
  if (message.includes('fetch failed')) return '通信に失敗しました。インターネット接続を確認してください'
  return UNKNOWN
}
