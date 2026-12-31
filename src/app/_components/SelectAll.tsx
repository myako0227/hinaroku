'use client'

import { useEffect, useRef } from 'react'

const boxes = (name: string): HTMLInputElement[] => [
  ...document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`),
]

/** 一覧のチェックボックス（name が同じもの）をまとめて選ぶ・外す。 */
export function SelectAll({ name }: { name: string }) {
  const all = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // 1 件ずつのチェックに、表示を合わせる。
    const sync = (): void => {
      if (!all.current) return
      const list = boxes(name)
      const count = list.filter((b) => b.checked).length
      all.current.checked = count > 0 && count === list.length
      all.current.indeterminate = count > 0 && count < list.length
    }
    sync()
    document.addEventListener('change', sync)
    return () => document.removeEventListener('change', sync)
  })

  return (
    <label className="flex min-h-8 items-center gap-2 text-sm">
      <input
        ref={all}
        type="checkbox"
        onChange={(e) => {
          for (const box of boxes(name)) box.checked = e.currentTarget.checked
        }}
        className="size-4 accent-accent"
      />
      すべて選択
    </label>
  )
}
