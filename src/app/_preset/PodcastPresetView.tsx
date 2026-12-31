'use client'

import { useState } from 'react'
import { SortableList } from '@/app/_components/SortableList'
import type { PodcastItem } from '@/lib/preset'
import { findSamePodcast, HTTP_URL } from '@/lib/preset-format'
import { DeletePresetButton } from './DeletePresetButton'
import { SavePresetButton } from './SavePresetButton'
import { PresetAdd } from './PresetAdd'
import { PresetSelect } from './PresetSelect'
import { PresetToolbar } from './PresetToolbar'
import { usePresetRows, type PresetSource } from './usePresetRows'

/** ポッドキャストのプリセットを表示する。並べ替え・編集して、チェックしたものを使う。 */
export function PodcastPresetView({
  bundled,
  registered,
}: {
  bundled: PresetSource<PodcastItem>[]
  registered: { url: string; name: string }[]
}) {
  const view = usePresetRows(bundled)
  const [deleted, setDeleted] = useState('')
  // 削除したあとは、プルダウンを作り直して「選択してください」に戻す。
  const [resets, setResets] = useState(0)
  const [editing, setEditing] = useState<number | null>(null)
  const [problem, setProblem] = useState('')
  const { loaded } = view

  function edit(id: number | null): void {
    setEditing(id)
    setProblem('')
  }

  /** 入力のたびに反映する。使えない URL の間は、直前の内容のままにする。 */
  function apply(form: HTMLFormElement, id: number): void {
    const data = new FormData(form)
    const url = String(data.get('url') ?? '').trim()
    const name = String(data.get('name') ?? '').trim()
    if (!HTTP_URL.test(url)) return setProblem('URL は http:// か https:// で始めてください。')
    if (view.rows.some((r) => r.id !== id && r.item.url === url)) return setProblem('この URL はプリセットにあります。')
    setProblem('')
    view.update(id, { url, name })
  }

  return (
    <>
      <div className="mt-5">
        <PresetSelect
          key={resets}
          label="読み込むプリセット"
          name="preset"
          options={bundled.map((p) => ({ id: p.id, name: p.name, count: p.items.length }))}
          onPick={(id) => {
            edit(null)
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

      {loaded && view.rows.length > 0 ? (
        <div className="mt-6">
          <PresetToolbar total={view.rows.length} count={view.selected.length} onToggleAll={view.toggleAll}>
            <PresetAdd
              kind="podcasts"
              selected={{ name: loaded.name, podcasts: view.selected }}
              count={view.selected.length}
              duplicates={view.selected
                .filter((item) => findSamePodcast(registered, item))
                .map((item) => item.name || item.url)}
            />
            <SavePresetButton
              key={`save-${loaded.id}`}
              kind="podcasts"
              presets={bundled}
              initialName={loaded.name}
              selected={() => view.selected}
              onSaved={view.reload}
            />
            <DeletePresetButton
              key={`delete-${loaded.id}`}
              kind="podcasts"
              id={loaded.id}
              name={loaded.name}
              onDeleted={(message) => {
                setDeleted(message)
                setResets((n) => n + 1)
                view.pick('')
              }}
            />
          </PresetToolbar>
          <SortableList
            key={loaded.serial}
            className="mt-2 space-y-2.5"
            itemClassName="card flex items-center gap-3 p-4"
            onReorder={view.reorder}
            items={view.rows.map(({ id, item }) => ({
              id,
              content:
                editing === id ? (
                  <form
                    onChange={(e) => apply(e.currentTarget, id)}
                    onSubmit={(e) => {
                      e.preventDefault()
                      edit(null)
                    }}
                    className="min-w-0 flex-1 space-y-3"
                  >
                    <label className="block">
                      <span className="field-label">フィード・チャンネル URL</span>
                      <input
                        name="url"
                        required
                        pattern="\s*[Hh][Tt][Tt][Pp][Ss]?://.+"
                        maxLength={2000}
                        defaultValue={item.url}
                        className="input mt-1 w-full"
                      />
                    </label>
                    <label className="block">
                      <span className="field-label">表示名（任意）</span>
                      <input name="name" maxLength={1000} defaultValue={item.name} className="input mt-1 w-full" />
                    </label>
                    {problem ? <p className="text-sm text-alert">{problem}</p> : null}
                    <button type="button" onClick={() => edit(null)} className="btn btn-ghost btn-xs">
                      閉じる
                    </button>
                  </form>
                ) : (
                  <>
                    <input
                      type="checkbox"
                      checked={view.checked.has(id)}
                      onChange={() => view.toggle(id)}
                      aria-label={`${item.name || item.url}を選択`}
                      className="size-4 shrink-0 accent-accent"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.name || item.url}</span>
                      {item.name ? <span className="block truncate text-xs text-muted">{item.url}</span> : null}
                    </span>
                    {findSamePodcast(registered, item) ? (
                      <span className="shrink-0 text-xs text-muted">登録済</span>
                    ) : null}
                    <button type="button" onClick={() => edit(id)} className="btn btn-ghost btn-xs shrink-0">
                      編集
                    </button>
                  </>
                ),
            }))}
          />
        </div>
      ) : null}
    </>
  )
}
