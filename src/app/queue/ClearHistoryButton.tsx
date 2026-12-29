'use client'

import { useRouter } from 'next/navigation'

/** 見出しの右に置く、一覧の削除ボタン。 */
export function ClearHistoryButton({
  action,
  label,
  onCleared,
}: {
  action: 'clearCanceled' | 'clearCompleted' | 'clearFailed'
  label: string
  /** 画面側で持っている一覧を読み直す。 */
  onCleared?: () => void
}) {
  const router = useRouter()
  const done = (): void => {
    onCleared?.()
    router.refresh()
  }
  return (
    <button
      type="button"
      onClick={() =>
        void fetch('/api/queue/manage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        }).finally(done)
      }
      className="btn btn-ghost btn-xs"
    >
      {label}
    </button>
  )
}
