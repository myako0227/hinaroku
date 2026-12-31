'use client'

import { useState, type FormEvent, type Ref } from 'react'
import type { PresetKind } from '@/lib/preset'
import { PRESET_HEADER } from '@/lib/preset-format'
import { savePresetAction } from './actions'

export const NOUNS: Record<PresetKind, string> = { rules: 'キーワード', podcasts: 'ポッドキャスト' }

export interface SaveDialogProps {
  kind: PresetKind
  /** プリセットに入れる内容。 */
  items: readonly object[]
  presets: readonly { id: string; name: string }[]
  /** 初めに入れておくプリセット名。 */
  initialName?: string
  dialog: Ref<HTMLDialogElement>
  onClose: () => void
  /** 保存できたあと。 */
  onDone: (message: string, id: string) => void
}

/** プリセット名を入れて、プリセットに追加する。同じ名前があれば、上書きするかを聞く。 */
export function SaveDialog({ kind, items, presets, initialName = '', dialog, onClose, onDone }: SaveDialogProps) {
  const [name, setName] = useState(initialName)
  const [confirming, setConfirming] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const trimmed = name.trim()
  const exists = presets.some((p) => p.name === trimmed)

  async function save(): Promise<void> {
    setFailed(false)
    setBusy(true)
    const key = kind === 'rules' ? 'keywords' : 'podcasts'
    const saved = await savePresetAction(kind, JSON.stringify({ ...PRESET_HEADER, name: trimmed, [key]: items })).catch(
      () => null,
    )
    setBusy(false)
    if (saved) onDone(`プリセット「${trimmed}」を${exists ? '上書き' : '追加'}しました。`, saved)
    else setFailed(true)
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!trimmed) return
    if (exists && !confirming) setConfirming(true)
    else void save()
  }

  return (
    <dialog ref={dialog} onClose={onClose} className="card m-auto w-full max-w-sm p-6 backdrop:bg-black/30">
      <form onSubmit={submit}>
        {confirming ? (
          <p className="text-sm break-all">プリセット「{trimmed}」は既にあります。上書きしますか？</p>
        ) : (
          <label className="block text-sm">
            <span className="text-muted">プリセット名</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              className="input mt-1 w-full"
            />
          </label>
        )}
        {failed ? (
          <p role="alert" className="mt-3 text-sm text-alert">
            プリセットに追加できませんでした。
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className="btn btn-primary btn-xs">
            {confirming ? 'はい' : '追加'}
          </button>
          {/* 確認の「いいえ」は名前の入力に戻る。閉じるのは、入力のときの「キャンセル」。 */}
          {confirming ? (
            <button key="no" type="button" onClick={() => setConfirming(false)} className="btn btn-ghost btn-xs">
              いいえ
            </button>
          ) : (
            <button key="cancel" type="button" onClick={onClose} className="btn btn-ghost btn-xs">
              キャンセル
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}
