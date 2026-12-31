'use client'

import { useRouter } from 'next/navigation'
import { useRef } from 'react'
import { useFormStatus } from 'react-dom'
import { importRegistrationsAction } from '@/app/_preset/actions'
import { MAX_FILE_BYTES } from '@/lib/preset-format'

function PickButton({ onClick }: { onClick: () => void }) {
  const { pending } = useFormStatus()
  return (
    <button type="button" onClick={onClick} disabled={pending} className="btn btn-primary">
      {pending ? '復元中…' : 'ファイルから設定内容を復元'}
    </button>
  )
}

/** 保存した設定内容のファイルを選ぶと、そのまま復元する。 */
export function RestoreForm() {
  const input = useRef<HTMLInputElement>(null)
  const router = useRouter()

  function pick(): void {
    if (!input.current) return
    // 同じファイルを選び直しても、復元できるようにする。
    input.current.value = ''
    input.current.click()
  }

  return (
    <form action={importRegistrationsAction} className="mt-4 border-t border-line pt-4">
      <PickButton onClick={pick} />
      <input
        ref={input}
        type="file"
        name="file"
        tabIndex={-1}
        accept=".json,application/json"
        aria-label="復元するファイル"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (!file) return
          // 大きすぎるファイルは送らずに、読めなかったときと同じ表示にする。
          if (file.size > MAX_FILE_BYTES) router.replace('/settings?import=error#transfer')
          else e.target.form?.requestSubmit()
        }}
        className="sr-only"
      />
    </form>
  )
}
