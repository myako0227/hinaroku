'use client'

import { useState } from 'react'
import { FileInput } from '@/app/_components/FileInput'

export interface PresetOption {
  id: string
  name: string
  count: number
}

/**
 * 読み込むプリセットのプルダウン。初期設定では「ファイルから読み込む」と「何も登録しない」も出し、
 * ファイルから読み込むときは、ファイルを選ぶボタンを出す。
 */
export function PresetSelect({
  label,
  name,
  fileName,
  options,
  onPick,
}: {
  label: string
  name: string
  /** 指定すると、初期設定の選択肢を出す。 */
  fileName?: string
  options: PresetOption[]
  onPick?: (choice: string) => void
}) {
  const [choice, setChoice] = useState('')

  return (
    <div>
      <label className="block text-sm">
        <span className="text-muted">{label}</span>
        <select
          name={name}
          required
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value)
            onPick?.(e.target.value)
          }}
          className="input mt-1 block min-h-11 w-full max-w-sm"
        >
          <option value="">選択してください</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {`${o.name}（${o.count}件）`}
            </option>
          ))}
          {fileName ? (
            <>
              <option value="file">ファイルから読み込む</option>
              <option value="none">何も登録しない</option>
            </>
          ) : null}
        </select>
      </label>
      {fileName && choice === 'file' ? (
        <div className="mt-2">
          <FileInput name={fileName} label={`${label}のファイル`} />
        </div>
      ) : null}
    </div>
  )
}
