import type { PresetKind } from '@/lib/preset'

const ADDED_TO: Record<PresetKind, string> = { rules: 'キーワード予約', podcasts: 'ポッドキャスト' }

const RESULTS: Record<string, { text: string; className: string }> = {
  overwritten: { text: 'プリセットで上書きしました。', className: 'text-emerald-700' },
  error: { text: 'プリセットを読み込めませんでした。ファイルを確認してください。', className: 'text-alert' },
}

/** 直前のプリセットの読み込みの結果。result は URL の preset の値。 */
export function PresetResult({ kind, result }: { kind: PresetKind; result: string | undefined }) {
  const added = { text: `${ADDED_TO[kind]}に追加しました。`, className: 'text-emerald-700' }
  const message = result === 'added' ? added : result ? RESULTS[result] : undefined
  return message ? (
    <p role="status" className={`mt-4 text-sm ${message.className}`}>
      {message.text}
    </p>
  ) : null
}
