// NHK らじる★らじるの聴取エリア。選べるのは、ライブ配信のある公式の 8 エリアだけ。
// 出典: NHK の公開設定 https://www.nhk.or.jp/radio/config/config_web.xml の stream_url（areajp / areakey）。
// 地域コードは JIS の都道府県コード（2 桁）の末尾に 0 を付けた 3 桁（例: 北海道 010、東京 130）。
// ライブ配信の取得で使うので、利用者には地域名だけを見せる。

export interface NhkArea {
  /** NHK の地域コード。 */
  code: string
  /** 表示名。 */
  name: string
}

export const NHK_AREAS: readonly NhkArea[] = [
  { code: '010', name: '札幌' },
  { code: '040', name: '仙台' },
  { code: '130', name: '東京' },
  { code: '230', name: '名古屋' },
  { code: '270', name: '大阪' },
  { code: '340', name: '広島' },
  { code: '380', name: '松山' },
  { code: '400', name: '福岡' },
]

/** 既定の聴取エリア（東京）。 */
export const DEFAULT_NHK_AREA_CODE = '130'

/** 地域コードが選択肢にあるか（外部入力の検証用）。 */
export function isNhkAreaCode(code: string): boolean {
  return NHK_AREAS.some((a) => a.code === code)
}

/** 地域コードから表示名を引く。無ければ null。 */
export function nhkAreaName(code: string): string | null {
  return NHK_AREAS.find((a) => a.code === code)?.name ?? null
}

/**
 * ライブ録音で使う配信エリアを決める。まず番組の地域（予約に記録された地域）を見る。
 * 選択肢にない地域（古い設定の値など）なら、設定の地域のうち選択肢にあるものを使う。どれも無ければ東京。
 */
export function resolveNhkHlsArea(preferred: string, fallbacks: readonly string[]): string {
  if (isNhkAreaCode(preferred)) return preferred
  return fallbacks.find((code) => isNhkAreaCode(code)) ?? DEFAULT_NHK_AREA_CODE
}
