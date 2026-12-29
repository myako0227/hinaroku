'use client'

import { useRef, useState, type MouseEvent } from 'react'
import { useFormStatus } from 'react-dom'

/** キーワードの「変更を保存」。有効のチェックを外して保存するときは、予約を取り消すかを聞く。 */
export function SaveRule({ wasEnabled }: { wasEnabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [word, setWord] = useState('')
  const { pending } = useFormStatus()
  // 保存が終わったことは、画面が変わらないので文言で知らせる。
  const [wasPending, setWasPending] = useState(false)
  const [saved, setSaved] = useState(false)
  if (pending !== wasPending) {
    setWasPending(pending)
    setSaved(!pending)
  }

  function ask(event: MouseEvent<HTMLButtonElement>): void {
    const fields = event.currentTarget.form?.elements
    const enabled = fields?.namedItem('enabled') as HTMLInputElement | null
    const input = fields?.namedItem('keyword') as HTMLInputElement | null
    if (!wasEnabled || enabled?.checked !== false) return
    event.preventDefault()
    setWord(input?.value.trim() ?? '')
    dialog.current?.showModal()
  }

  const close = (): void => dialog.current?.close()

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" onClick={ask} disabled={pending} className="btn btn-primary">
          {pending ? '保存中…' : '変更を保存'}
        </button>
        <p role="status" className="text-sm text-emerald-700">
          {saved ? '保存しました。' : ''}
        </p>
      </div>
      <dialog ref={dialog} className="card m-auto max-w-sm p-6 backdrop:bg-black/30">
        <p className="text-sm">「{word}」で登録済の番組予約を取り消しますか？</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" name="cancel" value="1" onClick={close} className="btn btn-primary btn-xs">
            はい
          </button>
          <button type="submit" name="cancel" value="0" onClick={close} className="btn btn-ghost btn-xs">
            いいえ
          </button>
          <button type="button" onClick={close} className="btn btn-ghost btn-xs">
            保存をやめる
          </button>
        </div>
      </dialog>
    </>
  )
}
