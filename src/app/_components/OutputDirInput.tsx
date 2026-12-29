'use client'

import { useRef, useState, type ReactNode } from 'react'
import { pickOutputDirAction } from '@/app/settings/actions'

/** 保存先の見出し・「フォルダ選択」ボタン・入力欄。直接の入力もできる。 */
export function OutputDirInput({
  label,
  defaultValue,
  placeholder,
  className,
}: {
  label: ReactNode
  defaultValue: string
  placeholder?: string
  className: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState(false)

  async function pick(): Promise<void> {
    setPicking(true)
    try {
      const dir = await pickOutputDirAction(input.current?.value ?? '')
      if (dir && input.current) input.current.value = dir
    } finally {
      setPicking(false)
    }
  }

  return (
    <>
      <div className="flex items-center gap-3">
        {label}
        <button type="button" onClick={() => void pick()} disabled={picking} className="btn btn-ghost btn-xs">
          フォルダ選択
        </button>
      </div>
      <input
        ref={input}
        name="output_dir"
        defaultValue={defaultValue}
        placeholder={placeholder}
        className={className}
      />
    </>
  )
}
