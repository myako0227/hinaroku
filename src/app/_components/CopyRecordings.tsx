'use client'

import { useActionState, type ReactNode } from 'react'
import { copyRecordedFilesAction } from '@/app/actions'

/**
 * 見出しの「コピー」ボタンと一覧。一覧のチェックボックスは form 属性で formId を指定する
 * （行の中に別のフォームがあるので、一覧をフォームで囲まない）。
 */
export function CopyRecordings({
  formId,
  heading,
  actions,
  children,
}: {
  formId: string
  heading: ReactNode
  /** 「コピー」の右に置く操作。 */
  actions?: ReactNode
  children: ReactNode
}) {
  const [message, copy, copying] = useActionState(copyRecordedFilesAction, '')

  return (
    <>
      <form id={formId} action={copy} />
      <div className="flex flex-wrap items-center gap-3">
        {heading}
        <button type="submit" form={formId} disabled={copying} className="btn btn-ghost btn-xs">
          {copying ? 'コピー中…' : 'コピー'}
        </button>
        {actions}
      </div>
      {message ? (
        <p role="status" className="mt-1 text-xs text-alert">
          {message}
        </p>
      ) : null}
      {children}
    </>
  )
}
