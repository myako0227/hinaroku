'use client'

import { useRef, useState } from 'react'
import { deletePodcastsAction } from './actions'

/** 一覧でチェックした番組の削除。確認してから削除する。 */
export function DeletePodcasts() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [ids, setIds] = useState<string[]>([])
  const [warning, setWarning] = useState('')

  function ask(): void {
    const boxes = document.querySelectorAll<HTMLInputElement>('input[name="podcastId"]:checked')
    const checked = Array.from(boxes, (box) => box.value)
    setIds(checked)
    setWarning(checked.length === 0 ? '対象のポッドキャストを選択してください。' : '')
    if (checked.length > 0) dialog.current?.showModal()
  }

  return (
    <div>
      <button type="button" onClick={ask} className="btn btn-ghost btn-xs">
        選択したポッドキャストを削除
      </button>
      {warning ? <p className="mt-2 text-xs text-alert">{warning}</p> : null}
      <dialog ref={dialog} className="card m-auto max-w-sm p-6 backdrop:bg-black/30">
        <p className="text-sm">選択した{ids.length}件のポッドキャストを削除しますか？</p>
        <form
          action={deletePodcastsAction}
          onSubmit={() => dialog.current?.close()}
          className="mt-4 flex flex-wrap gap-2"
        >
          {ids.map((id) => (
            <input key={id} type="hidden" name="id" value={id} />
          ))}
          <button type="submit" className="btn btn-danger btn-xs">
            削除
          </button>
          <button type="button" onClick={() => dialog.current?.close()} className="btn btn-ghost btn-xs">
            削除をやめる
          </button>
        </form>
      </dialog>
    </div>
  )
}
