// マッチング用のテキスト正規化ユーティリティ

// 長音記号(ー U+30FC)・各種ダッシュ（ハイフン U+2010〜水平バー U+2015・マイナス U+2212）。
// これらを ASCII ハイフンに寄せて表記ゆれ（「Ｊ－ＷＡＶＥ」「J—WAVE」「Jｰwave」等）を吸収する。
// チルダ（〜 U+301C / ~ U+FF5E→U+007E）は「範囲・波」を表し意味が異なるため統一対象にしない。
const DASH_LIKE = /[ー‐-―−]/g

/**
 * マッチング用にテキストを正規化する。
 * - Unicode NFKC で全角/半角・互換文字の揺れを吸収
 * - 書式制御文字(Cf: ゼロ幅スペース・BOM・双方向制御等)を除去（コピペ混入が一致を妨げないように）
 * - 長音記号・各種ダッシュを ASCII ハイフンに統一（DASH_LIKE 参照）
 * - 小文字化して英字の大小を無視
 * - 連続空白を単一化
 *
 * ひらがな↔カタカナ等のより強い畳み込みは誤マッチを増やすため意図的に行わない（表記ゆれは
 * ダッシュ統一と NFKC の範囲に留める。必要になったら計画書 Phase 6 に沿って個別に足す）。
 */
export function normalizeForMatch(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(DASH_LIKE, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * HTML 断片（radiko の info 等）をプレーンテキストにする。
 * エンティティを復元してからタグを除去するため、パーサでデコード済み・未デコードの
 * どちらの入力でも動く。
 */
export function htmlToText(input: string): string {
  if (!input) return ''
  const decoded = input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
  const stripped = decoded.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]+>/g, '')
  return stripped
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
