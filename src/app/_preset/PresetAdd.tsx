'use client'

import { useRef } from 'react'
import { PendingButton } from '@/app/_components/PendingButton'
import type { PresetKind } from '@/lib/preset'
import { PRESET_HEADER } from '@/lib/preset-format'
import { importPresetAction } from './actions'

const LABELS: Record<PresetKind, string> = {
  rules: 'キーワード予約に追加',
  podcasts: 'ポッドキャストに追加',
}
const MAX_NAMES = 3
const MAX_NAME_LENGTH = 60

const shorten = (name: string): string => (name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH)}…` : name)

function joinNames(names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMES).map(shorten).join('、')
  return names.length > MAX_NAMES ? `${shown} ほか${names.length - MAX_NAMES}件` : shown
}

/** チェックしたものを登録に追加する。登録済みがあれば、上書きするかを聞く。 */
export function PresetAdd({
  kind,
  selected,
  count,
  duplicates,
}: {
  kind: PresetKind
  selected: object
  count: number
  duplicates: readonly string[]
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const onlyDuplicates = duplicates.length === count
  const close = (): void => dialog.current?.close()

  return (
    <form action={importPresetAction} onSubmit={close}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="json" value={JSON.stringify({ ...PRESET_HEADER, ...selected })} />
      {duplicates.length === 0 ? (
        <>
          <input type="hidden" name="mode" value="add" />
          <PendingButton
            label={LABELS[kind]}
            pendingLabel="追加中…"
            disabled={count === 0}
            className="btn btn-primary btn-xs"
          />
        </>
      ) : (
        <button type="button" onClick={() => dialog.current?.showModal()} className="btn btn-primary btn-xs">
          {LABELS[kind]}
        </button>
      )}
      <dialog ref={dialog} className="card m-auto max-w-sm p-6 backdrop:bg-black/30">
        <p className="text-sm break-all">すでに{joinNames(duplicates)}が登録済みです。上書きしますか？</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" name="mode" value="overwrite" className="btn btn-primary btn-xs">
            はい
          </button>
          {/* 登録済みのほかに足すものが無ければ、出さない。 */}
          {onlyDuplicates ? null : (
            <button type="submit" name="mode" value="add" className="btn btn-ghost btn-xs">
              登録済み以外だけ追加する
            </button>
          )}
          <button type="button" onClick={close} className="btn btn-ghost btn-xs">
            キャンセル
          </button>
        </div>
      </dialog>
    </form>
  )
}
