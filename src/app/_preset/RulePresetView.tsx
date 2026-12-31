'use client'

import { useState } from 'react'
import { SortableList } from '@/app/_components/SortableList'
import type { StationRegion } from '@/epg/radiko'
import type { KeywordItem } from '@/lib/preset'
import { ruleSummary } from '@/lib/rule-summary'
import { DeletePresetButton } from './DeletePresetButton'
import { PresetAdd } from './PresetAdd'
import { PresetSelect } from './PresetSelect'
import { PresetToolbar } from './PresetToolbar'
import { RuleEditor } from './RuleEditor'
import { SavePresetButton } from './SavePresetButton'
import { usePresetRows, type PresetSource } from './usePresetRows'

/** キーワードのプリセットを、キーワード予約の画面と同じ形で表示する。並べ替え・編集して、チェックしたものを使う。 */
export function RulePresetView({
  bundled,
  registered,
  catalog,
}: {
  bundled: PresetSource<KeywordItem>[]
  registered: string[]
  catalog: StationRegion[]
}) {
  const view = usePresetRows(bundled)
  const [deleted, setDeleted] = useState('')
  // 削除したあとは、プルダウンを作り直して「選択してください」に戻す。
  const [resets, setResets] = useState(0)
  const [shown, setShown] = useState(0)
  const detail = view.rows.find((r) => r.id === shown) ?? view.rows[0]
  const existing = new Set(registered)
  const { loaded } = view

  return (
    <>
      <div className="mt-5">
        <PresetSelect
          key={resets}
          label="読み込むプリセット"
          name="preset"
          options={bundled.map((p) => ({ id: p.id, name: p.name, count: p.items.length }))}
          onPick={(id) => {
            setShown(0)
            setDeleted('')
            view.pick(id)
          }}
        />
        {deleted ? (
          <p role="status" className="mt-2 text-sm text-emerald-700">
            {deleted}
          </p>
        ) : null}
      </div>

      {loaded && detail ? (
        <>
          <PresetToolbar total={view.rows.length} count={view.selected.length} onToggleAll={view.toggleAll}>
            <PresetAdd
              kind="rules"
              selected={{ name: loaded.name, keywords: view.selected }}
              count={view.selected.length}
              duplicates={view.selected.filter((item) => existing.has(item.keyword)).map((item) => item.keyword)}
            />
            <SavePresetButton
              key={`save-${loaded.id}`}
              kind="rules"
              presets={bundled}
              initialName={loaded.name}
              selected={() => view.selected}
              onSaved={view.reload}
            />
            <DeletePresetButton
              key={`delete-${loaded.id}`}
              kind="rules"
              id={loaded.id}
              name={loaded.name}
              onDeleted={(message) => {
                setDeleted(message)
                setResets((n) => n + 1)
                view.pick('')
              }}
            />
          </PresetToolbar>
          <div className="mt-3 grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
            <section aria-label="プリセットのキーワード一覧" className="min-w-0">
              <SortableList
                key={loaded.serial}
                className="space-y-2"
                itemClassName="flex items-start gap-1"
                handleClassName="mt-4"
                onReorder={view.reorder}
                items={view.rows.map(({ id, item }) => ({
                  id,
                  content: (
                    <>
                      <input
                        type="checkbox"
                        checked={view.checked.has(id)}
                        onChange={() => view.toggle(id)}
                        aria-label={`${item.keyword}を選択`}
                        className="mt-4 size-4 shrink-0 accent-accent"
                      />
                      <button
                        type="button"
                        onClick={() => setShown(id)}
                        aria-current={id === detail.id ? 'true' : undefined}
                        className={`block min-w-0 flex-1 rounded-xl border-2 bg-surface px-4 py-3 text-left ${id === detail.id ? 'border-accent' : 'border-line'}`}
                      >
                        <span className={`flex font-bold ${item.enabled ? '' : 'text-muted'}`}>
                          <span className="truncate" title={item.keyword}>
                            {item.keyword}
                          </span>
                          {item.enabled ? null : <span className="shrink-0">（停止中）</span>}
                        </span>
                        <span className="block text-xs text-muted">
                          {ruleSummary(item)}
                          {existing.has(item.keyword) ? '・登録済' : ''}
                        </span>
                      </button>
                    </>
                  ),
                }))}
              />
            </section>

            <section className="card p-6">
              <RuleEditor
                key={`${loaded.serial}/${detail.id}`}
                item={detail.item}
                catalog={catalog}
                isDuplicate={(keyword) => view.rows.some((r) => r.id !== detail.id && r.item.keyword === keyword)}
                onChange={(next) => view.update(detail.id, next)}
              />
            </section>
          </div>
        </>
      ) : null}
    </>
  )
}
