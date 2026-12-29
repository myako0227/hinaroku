'use client'

import { useRef, useState } from 'react'
import { deleteRulesAction } from '@/app/casts/actions'

/** 一覧でチェックしたキーワードの削除。予約を取り消すかを聞いてから削除する。 */
export function DeleteRules() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [ids, setIds] = useState<string[]>([])
  const [warning, setWarning] = useState('')

  function ask(): void {
    const boxes = document.querySelectorAll<HTMLInputElement>('input[name="ruleId"]:checked')
    const checked = Array.from(boxes, (box) => box.value)
    setIds(checked)
    setWarning(checked.length === 0 ? '削除するキーワードをチェックしてください。' : '')
    if (checked.length > 0) dialog.current?.showModal()
  }

  return (
    <div className="mt-3">
      <button type="button" onClick={ask} className="btn btn-ghost btn-xs">
        選択したキーワードを削除
      </button>
      {warning ? <p className="mt-2 text-xs text-alert">{warning}</p> : null}
      <dialog ref={dialog} className="card m-auto max-w-sm p-6 backdrop:bg-black/30">
        <p className="text-sm">削除するキーワードで登録済の番組予約を取り消しますか？</p>
        <form action={deleteRulesAction} onSubmit={() => dialog.current?.close()} className="mt-4 flex flex-wrap gap-2">
          {ids.map((id) => (
            <input key={id} type="hidden" name="id" value={id} />
          ))}
          <button type="submit" name="cancel" value="1" className="btn btn-primary btn-xs">
            はい
          </button>
          <button type="submit" name="cancel" value="0" className="btn btn-ghost btn-xs">
            いいえ
          </button>
          <button type="button" onClick={() => dialog.current?.close()} className="btn btn-ghost btn-xs">
            削除をやめる
          </button>
        </form>
      </dialog>
    </div>
  )
}
