'use client'

import { useRef, useState } from 'react'
import { NOUNS, SaveDialog, type SaveDialogProps } from './SaveDialog'

/** 「選択した…をプリセットに追加」。押したときに、選択している内容を取る。 */
export function SavePresetButton({
  kind,
  presets,
  initialName,
  selected,
  onSaved,
  label,
}: Pick<SaveDialogProps, 'kind' | 'presets' | 'initialName'> & {
  selected: () => readonly object[]
  onSaved?: (id: string) => void
  /** ボタンの文言。省くと、プリセットの画面の文言。 */
  label?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<readonly object[] | null>(null)
  const [message, setMessage] = useState({ text: '', failed: false })

  function open(): void {
    const next = selected()
    if (next.length === 0) {
      setMessage({ text: `対象の${NOUNS[kind]}を選択してください。`, failed: true })
      return
    }
    setMessage({ text: '', failed: false })
    setItems(next)
  }

  // ダイアログは開くたびに作り直して、入力を初めの状態にする。
  const mount = (node: HTMLDialogElement | null): void => {
    dialog.current = node
    if (node && !node.open) node.showModal()
  }

  return (
    <div>
      <button type="button" onClick={open} className="btn btn-ghost btn-xs">
        {label ?? 'プリセットを作成・更新'}
      </button>
      {message.text ? (
        <p role="status" className={`mt-2 text-xs ${message.failed ? 'text-alert' : 'text-emerald-700'}`}>
          {message.text}
        </p>
      ) : null}
      {items ? (
        <SaveDialog
          kind={kind}
          items={items}
          presets={presets}
          initialName={initialName}
          dialog={mount}
          onClose={() => setItems(null)}
          onDone={(text, id) => {
            setItems(null)
            setMessage({ text, failed: false })
            onSaved?.(id)
          }}
        />
      ) : null}
    </div>
  )
}
