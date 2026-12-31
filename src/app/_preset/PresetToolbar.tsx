'use client'

import type { ReactNode } from 'react'

/** 一覧の上の「すべて選択」と、その右に並べるボタン。 */
export function PresetToolbar({
  count,
  total,
  onToggleAll,
  children,
}: {
  count: number
  total: number
  onToggleAll: () => void
  children: ReactNode
}) {
  return (
    <div className="mt-6 flex flex-wrap items-start gap-x-3 gap-y-2">
      <label className="flex min-h-8 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={total > 0 && count === total}
          onChange={onToggleAll}
          className="size-4 accent-accent"
        />
        すべて選択
      </label>
      {children}
    </div>
  )
}
