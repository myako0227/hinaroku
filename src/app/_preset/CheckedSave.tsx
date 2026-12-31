'use client'

import type { PresetKind } from '@/lib/preset'
import { SavePresetButton } from './SavePresetButton'

/** 登録の一覧でチェックしたものを、プリセットに追加する。順は画面の並びにする。 */
export function CheckedSave({
  kind,
  checkboxName,
  items,
  presets,
}: {
  kind: PresetKind
  checkboxName: string
  items: readonly { id: number; item: object }[]
  presets: readonly { id: string; name: string }[]
}) {
  function selected(): object[] {
    const byId = new Map(items.map((i) => [String(i.id), i.item]))
    const boxes = document.querySelectorAll<HTMLInputElement>(`input[name="${checkboxName}"]:checked`)
    return Array.from(boxes, (box) => byId.get(box.value)).filter((item) => item !== undefined)
  }

  return (
    <SavePresetButton
      kind={kind}
      presets={presets}
      selected={selected}
      label={kind === 'rules' ? '選択したキーワードでプリセット作成' : '選択したポッドキャストでプリセット作成'}
    />
  )
}
