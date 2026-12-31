'use client'

import { useRef, useState } from 'react'
import { MAX_FILE_BYTES } from '@/lib/preset-format'

/** ファイルを選ぶボタンと、選んだファイル名。 */
export function FileInput({ name, label }: { name: string; label: string }) {
  const [chosen, setChosen] = useState('')
  const [tooBig, setTooBig] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => input.current?.click()} className="btn btn-primary">
        ファイルを選択
      </button>
      <span className="text-sm text-muted">{chosen || '選択されていません'}</span>
      {/* 見た目はボタンにする。未選択の送信を止められるように、入力欄は隠すだけにする。 */}
      <input
        ref={input}
        type="file"
        name={name}
        required
        tabIndex={-1}
        accept=".json,application/json"
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0]
          const rejected = (file?.size ?? 0) > MAX_FILE_BYTES
          // 大きすぎるファイルは送らないように、選択を外す。
          if (rejected) e.target.value = ''
          setTooBig(rejected)
          setChosen(rejected ? '' : (file?.name ?? ''))
        }}
        className="sr-only"
      />
      {tooBig ? (
        <p role="alert" className="w-full text-sm text-alert">
          読み込めませんでした。ファイルを確認してください。
        </p>
      ) : null}
    </div>
  )
}
