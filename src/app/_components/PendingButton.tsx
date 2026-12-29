'use client'

import { useState, type MouseEvent } from 'react'
import { useFormStatus } from 'react-dom'

/** 送信中は押せなくして、処理中の文言を出すボタン。doneLabel を渡すと、終わった後に隣へ知らせる。 */
export function PendingButton({
  label,
  pendingLabel,
  doneLabel,
  className,
  disabled = false,
  onClick,
  formAction,
}: {
  label: string
  pendingLabel: string
  doneLabel?: string
  className: string
  disabled?: boolean
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
  /** フォームの action と別の処理を呼ぶとき。 */
  formAction?: (formData: FormData) => void
}) {
  const { pending } = useFormStatus()
  // 同じフォームに別のボタンがあるので、このボタン（Enter での送信を含む）から送ったときだけ文言を変える。
  const [clicked, setClicked] = useState(false)
  const [done, setDone] = useState(false)
  const [wasPending, setWasPending] = useState(false)
  if (pending !== wasPending) {
    setWasPending(pending)
    setDone(!pending && clicked)
    if (!pending) setClicked(false)
  }
  return (
    <>
      <button
        type="submit"
        formAction={formAction}
        disabled={disabled || pending}
        onClick={(e) => {
          setClicked(true)
          onClick?.(e)
        }}
        className={className}
      >
        {pending && clicked ? pendingLabel : label}
      </button>
      {doneLabel ? (
        <span role="status" className="self-center text-sm text-emerald-700">
          {done ? doneLabel : ''}
        </span>
      ) : null}
    </>
  )
}
