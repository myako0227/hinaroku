'use client'

import { useState, useTransition, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'

export interface SortableRow {
  id: number
  /** 行の中身（サーバコンポーネント側で組み立てた JSX をそのまま渡す） */
  content: ReactNode
}

interface SortableListProps {
  items: readonly SortableRow[]
  /** 並べ替え確定時に呼ぶ Server Action。表示順の id 配列（先頭が一番上）を渡す。 */
  onReorder: (ids: number[]) => Promise<void>
  /** <ul> に付けるクラス（各画面の既存レイアウトをそのまま使う） */
  className?: string
  /** 各 <li> に付けるクラス */
  itemClassName?: string
  /** ドラッグハンドルに足すクラス（複数行の行では 'mt-0.5 self-start' などで頭に揃える） */
  handleClassName?: string
}

/** from の要素を to の位置へ動かした新しい配列を返す（元の配列は変更しない）。 */
function arrayMove(ids: readonly number[], from: number, to: number): number[] {
  const next = [...ids]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

function sameOrder(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** 集合として同一か（並びは無視）。サーバ側の増減（登録/削除）を検知して楽観表示を捨てるため。 */
function sameMembers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(b)
  return a.every((v) => set.has(v))
}

/**
 * ドラッグ&ドロップで並べ替えできる登録リスト。
 *
 * - 行全体ではなく左端のハンドル（⠿）だけをドラッグ対象にする。行の中のリンクを普通にクリック/
 *   ドラッグできるようにするため（行全体を draggable にするとリンクのドラッグと衝突する）。
 * - ハンドルはボタンなので、フォーカスして ↑↓ キーでも動かせる（ドラッグできない環境の代替手段）。
 * - 並びはドラッグ中に楽観的に画面へ反映し、離した時点で Server Action に保存する。
 *   保存後の再描画で items が更新されるが、id の集合が変わらない限り画面の並びは変わらない。
 */
export function SortableList({ items, onReorder, className, itemClassName, handleClassName }: SortableListProps) {
  const serverIds = items.map((i) => i.id)
  const [localIds, setLocalIds] = useState<number[] | null>(null)
  const [dragId, setDragId] = useState<number | null>(null)
  const [pending, startTransition] = useTransition()

  // 登録/削除でサーバ側の顔ぶれが変わったら楽観表示は捨てる（消えた行を出し続けない）。
  const ids = localIds && sameMembers(localIds, serverIds) ? localIds : serverIds
  const contentById = new Map(items.map((i) => [i.id, i.content]))

  const save = (next: number[]): void => {
    setLocalIds(next)
    if (sameOrder(next, serverIds)) return
    startTransition(async () => {
      await onReorder(next)
    })
  }

  const handleDragStart = (id: number) => (e: DragEvent<HTMLButtonElement>) => {
    // ハンドルは小さいので、ドラッグ中の見た目は行そのものにする。
    const row = e.currentTarget.closest('li')
    if (row) e.dataTransfer.setDragImage(row, 24, 16)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(id)) // Firefox はデータが無いとドラッグが始まらない
    setDragId(id)
  }

  const handleDragOver =
    (overId: number) =>
    (e: DragEvent<HTMLLIElement>): void => {
      if (dragId === null) return
      e.preventDefault() // これが無いとドロップできない
      e.dataTransfer.dropEffect = 'move'
      const from = ids.indexOf(dragId)
      const to = ids.indexOf(overId)
      if (from < 0 || to < 0 || from === to) return
      setLocalIds(arrayMove(ids, from, to))
    }

  // drop（ドロップ先）と dragEnd（ドラッグ元）は両方発火するため、先に来た方だけが保存する。
  const commit = (): void => {
    if (dragId === null) return
    setDragId(null)
    if (localIds) save(localIds)
  }

  const handleKeyDown =
    (id: number) =>
    (e: KeyboardEvent<HTMLButtonElement>): void => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      const from = ids.indexOf(id)
      const to = e.key === 'ArrowUp' ? from - 1 : from + 1
      if (from < 0 || to < 0 || to >= ids.length) return
      e.preventDefault()
      save(arrayMove(ids, from, to))
    }

  return (
    <ul className={className} aria-busy={pending}>
      {ids.map((id, index) => (
        <li
          key={id}
          onDragOver={handleDragOver(id)}
          onDrop={(e) => {
            e.preventDefault()
            commit()
          }}
          className={`${itemClassName ?? ''} ${dragId === id ? 'opacity-40' : ''}`}
        >
          <button
            type="button"
            draggable
            onDragStart={handleDragStart(id)}
            onDragEnd={commit}
            onKeyDown={handleKeyDown(id)}
            title="ドラッグ、または ↑↓ キーで並べ替え"
            aria-label={`並べ替え（現在 ${index + 1} / ${ids.length} 番目）`}
            className={`shrink-0 cursor-grab touch-none select-none rounded px-1 text-muted transition-colors hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 active:cursor-grabbing ${handleClassName ?? ''}`}
          >
            ⠿
          </button>
          {contentById.get(id)}
        </li>
      ))}
    </ul>
  )
}
