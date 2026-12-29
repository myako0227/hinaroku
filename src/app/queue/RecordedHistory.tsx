import type { RecordedRow } from '@/lib/db'
import { CopyRecordings } from '@/app/_components/CopyRecordings'
import { formatBroadcast, formatSavedAt } from '@/lib/format'
import { openRecordedAction } from './actions'
import { ClearHistoryButton } from './ClearHistoryButton'

const SOURCE_LABELS: Record<string, string> = {
  radiko: 'radiko',
  nhk: 'NHKラジオ',
  'nhk-ondemand': 'らじる聴き逃し',
  podcast: 'ポッドキャスト',
}

/** 2 行目に出す項目。 */
function detailsOf(r: RecordedRow): string[] {
  const broadcast = r.broadcast_at && formatBroadcast(r.broadcast_at)
  const saved = `録音日時 ${formatSavedAt(r.recorded_at)}`
  // radiko は、放送局とキーワードも出す。
  if (r.source === 'radiko' || r.source === 'nhk') {
    return [
      broadcast,
      r.station_name || r.station_id,
      r.keyword && `キーワード「${r.keyword}」`,
      saved,
      r.file_path,
    ].filter(Boolean)
  }
  return [broadcast, saved, r.file_path].filter(Boolean)
}

const COPY_FORM_ID = 'copy-history'

function HistoryRow({ row }: { row: RecordedRow }) {
  // ポッドキャストは、登録時の表示名を番組タイトルの前に出す。
  const show = row.source === 'podcast' ? row.station_name : ''
  const checkboxId = `recorded-${row.id}`
  return (
    <li className="py-3 text-sm">
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          id={checkboxId}
          name="id"
          value={row.id}
          form={COPY_FORM_ID}
          aria-label={`${row.title}を選ぶ`}
          className="mt-1 shrink-0 accent-accent"
        />
        <span className="badge shrink-0 bg-black/5 text-muted">{SOURCE_LABELS[row.source] ?? row.source}</span>
        <form action={openRecordedAction} className="min-w-0 flex-1 break-words">
          <input type="hidden" name="id" value={row.id} />
          {show ? <span className="mr-2 text-muted">{show}</span> : null}
          <button type="submit" title="保存先を開く" className="text-left font-medium text-accent underline">
            {row.title}
          </button>
        </form>
      </div>
      {/* 番組名は保存先を開くので、選ぶのはチェックボックスかこの行。 */}
      <label
        htmlFor={checkboxId}
        className="mt-1 flex cursor-pointer flex-wrap gap-x-3 text-xs break-all text-emerald-700"
      >
        {detailsOf(row).map((text) => (
          <span key={text}>{text}</span>
        ))}
      </label>
    </li>
  )
}

export function RecordedHistory({ rows }: { rows: readonly RecordedRow[] }) {
  const heading = (
    <>
      <h2 className="section-title">完了</h2>
      <span className="text-sm text-muted tabular-nums">{rows.length} 件</span>
    </>
  )
  return (
    <section className="mt-6">
      {rows.length === 0 ? (
        <>
          <div className="flex items-center gap-3">{heading}</div>
          <p className="mt-2 text-sm text-muted">完了の記録はまだありません。</p>
        </>
      ) : (
        <CopyRecordings
          formId={COPY_FORM_ID}
          heading={heading}
          actions={<ClearHistoryButton action="clearCompleted" label="完了履歴を削除" />}
        >
          <ul className="card mt-2 divide-y divide-line px-4">
            {rows.map((r) => (
              <HistoryRow key={r.id} row={r} />
            ))}
          </ul>
        </CopyRecordings>
      )}
    </section>
  )
}
