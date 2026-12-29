'use client'

import { useState } from 'react'
import type { EnqueueItem } from '@/lib/queue-types'

// 各ページのフォームからサーバ側キュー（/api/queue）へ追加する共有ヘルパ。
// 実行・進捗はサーバの常駐ワーカーが担い、進捗表示は /queue タブで行う
// （ページ遷移やサーバ再起動でもキューは消えない）。

export async function enqueueDownloads(items: readonly EnqueueItem[]): Promise<number> {
  const res = await fetch('/api/queue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  })
  const data = (await res.json().catch(() => null)) as { ok?: boolean; added?: number; message?: string } | null
  if (!res.ok || !data?.ok || typeof data.added !== 'number') {
    throw new Error(data?.message || `録音の追加に失敗しました (${res.status})`)
  }
  return data.added
}

export interface EnqueueState {
  /** 直近の追加結果メッセージ（空=未実行） */
  note: string
  isError: boolean
  /** 追加の通信中（連続で押せないようにする） */
  sending: boolean
  /** 追加せずに注意を表示する */
  warn: (message: string) => void
  /** キューに追加する。成功したら true。 */
  add: (items: readonly EnqueueItem[]) => Promise<boolean>
}

/** フォーム用の enqueue フック。結果メッセージは <QueueAddNote> で表示する。 */
export function useEnqueue(): EnqueueState {
  const [note, setNote] = useState('')
  const [isError, setIsError] = useState(false)

  const [sending, setSending] = useState(false)

  function warn(message: string): void {
    setIsError(true)
    setNote(message)
  }

  async function add(items: readonly EnqueueItem[]): Promise<boolean> {
    if (items.length === 0) return false
    setSending(true)
    try {
      const added = await enqueueDownloads(items)
      setIsError(false)
      setNote(added > 0 ? `${added} 件を追加しました。` : 'すでに追加されています。')
      if (added === 0) setIsError(true)
      return true
    } catch (e) {
      setIsError(true)
      setNote(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setSending(false)
    }
  }

  return { note, isError, sending, warn, add }
}
