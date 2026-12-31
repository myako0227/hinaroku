'use client'

import { useRef, useState } from 'react'
import type { PresetKind } from '@/lib/preset'
import { deletePresetAction } from './actions'

/** 表示しているプリセットの削除。確認してから削除する。 */
export function DeletePresetButton({
  kind,
  id,
  name,
  onDeleted,
}: {
  kind: PresetKind
  id: string
  name: string
  onDeleted: (message: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  async function remove(): Promise<void> {
    setFailed(false)
    setBusy(true)
    const deleted = await deletePresetAction(kind, id).catch(() => false)
    setBusy(false)
    dialog.current?.close()
    if (deleted) onDeleted(`プリセット「${name}」を削除しました。`)
    else setFailed(true)
  }

  return (
    <div>
      <button type="button" onClick={() => dialog.current?.showModal()} className="btn btn-ghost btn-xs">
        プリセットを削除
      </button>
      {failed ? (
        <p role="alert" className="mt-2 text-xs text-alert">
          プリセットを削除できませんでした。
        </p>
      ) : null}
      <dialog ref={dialog} className="card m-auto max-w-sm p-6 backdrop:bg-black/30">
        <p className="text-sm break-all">プリセット「{name}」を削除しますか？</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => void remove()} disabled={busy} className="btn btn-danger btn-xs">
            削除
          </button>
          <button type="button" onClick={() => dialog.current?.close()} className="btn btn-ghost btn-xs">
            キャンセル
          </button>
        </div>
      </dialog>
    </div>
  )
}
