'use client'

import { useRef, useState, type ReactNode } from 'react'

const PAGE_SIZE = 20

/** 一覧をページに分けて表示する（既定は 20 件ずつ）。 */
export function PagedList<T>({
  items,
  renderItem,
  pageSize = PAGE_SIZE,
  listClassName = 'card divide-y divide-line px-4',
}: {
  items: readonly T[]
  renderItem: (item: T) => ReactNode
  pageSize?: number
  listClassName?: string
}) {
  const [requested, setPage] = useState(0)
  const top = useRef<HTMLDivElement>(null)
  const pages = Math.max(1, Math.ceil(items.length / pageSize))
  // 絞り込みで件数が減ったら、最後のページに寄せる。
  const page = Math.min(requested, pages - 1)
  const move = (to: number): void => {
    setPage(to)
    top.current?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div ref={top} className="mt-3 scroll-mt-16">
      <ul className={listClassName}>{items.slice(page * pageSize, (page + 1) * pageSize).map(renderItem)}</ul>
      {pages > 1 ? (
        <nav aria-label="ページ" className="mt-3 flex items-center justify-center gap-3">
          <button type="button" disabled={page === 0} onClick={() => move(page - 1)} className="btn btn-ghost btn-xs">
            前へ
          </button>
          <span className="text-xs tabular-nums text-muted">
            {page + 1} / {pages}
          </span>
          <button
            type="button"
            disabled={page === pages - 1}
            onClick={() => move(page + 1)}
            className="btn btn-ghost btn-xs"
          >
            次へ
          </button>
        </nav>
      ) : null}
    </div>
  )
}
