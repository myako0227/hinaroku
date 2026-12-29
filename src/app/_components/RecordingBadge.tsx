const LABELS = { reserved: '予約済', recording: '録音中', recorded: '録音済' } as const

/** 番組の行に出す、予約と録音の状態。番組表・番組検索・キーワード・予約の画面で同じ見た目にする。 */
export function RecordingBadge({ state }: { state: keyof typeof LABELS }) {
  return <span className="badge shrink-0 bg-emerald-500/15 text-emerald-700">{LABELS[state]}</span>
}
