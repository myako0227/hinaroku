'use client'

import { useRef, useState } from 'react'

export interface PresetSource<T> {
  id: string
  name: string
  items: T[]
}

interface Loaded<T> {
  /** 一覧のプリセットの id。 */
  id: string
  name: string
  rows: { id: number; item: T }[]
  /** 読み込み直すたびに変える。並べ替えの表示などを作り直すため。 */
  serial: number
}

/** 選んだプリセットを、画面で並べ替え・編集できる形で持つ。チェックした行も持つ。 */
export function usePresetRows<T>(bundled: readonly PresetSource<T>[]) {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set())
  const latest = useRef(0)

  function show(source: PresetSource<T> | null): void {
    const serial = ++latest.current
    setLoaded(
      source && {
        id: source.id,
        name: source.name,
        rows: source.items.map((item, id) => ({ id, item })),
        serial,
      },
    )
    setChecked(new Set())
  }

  function pick(id: string): void {
    show(bundled.find((p) => p.id === id) ?? null)
  }

  const rows = loaded?.rows ?? []
  const selected = rows.filter((r) => checked.has(r.id)).map((r) => r.item)

  return {
    loaded,
    rows,
    checked,
    selected,
    pick,
    /** 開いているプリセットを上書きしたときは、保存した内容で表示し直す。 */
    reload(id: string): void {
      const name = bundled.find((p) => p.id === id)?.name
      if (loaded?.id === id && name) show({ id, name, items: selected })
    },
    toggle(id: number): void {
      setChecked((now) => {
        const next = new Set(now)
        if (!next.delete(id)) next.add(id)
        return next
      })
    },
    toggleAll(): void {
      setChecked((now) => new Set(now.size === rows.length ? [] : rows.map((r) => r.id)))
    },
    async reorder(ids: number[]): Promise<void> {
      setLoaded((now) => {
        if (!now) return now
        const byId = new Map(now.rows.map((r) => [r.id, r]))
        return { ...now, rows: ids.flatMap((id) => byId.get(id) ?? []) }
      })
    },
    update(id: number, item: T): void {
      setLoaded((now) => now && { ...now, rows: now.rows.map((r) => (r.id === id ? { id, item } : r)) })
    },
  }
}
