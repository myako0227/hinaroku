'use client'

import Link from 'next/link'
import type { EnqueueState } from './enqueue'

/** キュー追加結果の共通表示。成功時は録音履歴の画面を案内する。 */
export function QueueAddNote({ state }: { state: Pick<EnqueueState, 'note' | 'isError'> }) {
  if (!state.note) return null
  if (state.isError) return <p className="mt-2 text-xs text-alert">{state.note}</p>
  return (
    <p className="mt-2 text-xs text-emerald-700">
      {state.note} 進捗は
      <Link href="/queue" className="underline">
        録音履歴
      </Link>
      で確認できます
    </p>
  )
}
