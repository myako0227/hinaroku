'use client'

import { useState, type FormEvent } from 'react'
import { useEnqueue } from '../../_queue/enqueue'
import { QueueAddNote } from '../../_queue/QueueAddNote'
import { useDownloadState } from '../../_queue/useDownloadState'
import { RecordingBadge } from '../../_components/RecordingBadge'

export interface EpisodeItem {
  guid: string
  title: string
  ft: string
  durationSec: number
  hasAudio: boolean
  downloaded: boolean
  /** DL済だが保存先の実ファイルが消えている（＝「DL済」表示は残しつつ再DL 可能にする）。 */
  fileMissing: boolean
  /** キューの待機中・実行中にある */
  queued: boolean
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return ''
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function toggleAll(form: HTMLFormElement | null, checked: boolean): void {
  if (!form) return
  form.querySelectorAll<HTMLInputElement>('input[name="guid"]:not(:disabled)').forEach((c) => {
    c.checked = checked
  })
}

export function EpisodeSelector({ podcastId, items }: { podcastId: number; items: readonly EpisodeItem[] }) {
  const enqueue = useEnqueue()

  const { state, reload } = useDownloadState()
  // この画面で追加した guid。録り直した回は「ファイル無し」を消す。
  const [addedGuids, setAddedGuids] = useState<Set<string>>(new Set())
  const isRecording = (it: EpisodeItem): boolean =>
    state ? state.queued.includes(`podcast|${podcastId}|${it.guid}`) : it.queued
  const isRecorded = (it: EpisodeItem): boolean => it.downloaded || Boolean(state?.podcast.includes(it.guid))
  const isFileMissing = (it: EpisodeItem): boolean => it.fileMissing && !addedGuids.has(it.guid)
  // 録音できるのは、音声があり、未録音かファイルが消えていて、録音中でない回。
  const isSelectable = (it: EpisodeItem): boolean =>
    it.hasAudio && (!isRecorded(it) || isFileMissing(it)) && !isRecording(it)

  function handleSubmit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault()
    const form = e.currentTarget
    const boxes = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="guid"]:checked:not(:disabled)'))
    const guids = boxes.map((box) => box.value)
    if (guids.length === 0) {
      enqueue.warn('録音対象をチェックして下さい。')
      return
    }
    // 録音中の一覧に回のタイトルを出すために、タイトルも渡す。
    const titles = Object.fromEntries(items.filter((it) => guids.includes(it.guid)).map((it) => [it.guid, it.title]))
    // 回ごとに 1 件ずつ追加する（件数・進み具合・キャンセルを回ごとにする）。
    void enqueue
      .add(
        guids.map((guid) => ({
          kind: 'podcast' as const,
          label: titles[guid] ?? guid,
          payload: { podcastId, guids: [guid], titles: { [guid]: titles[guid] ?? '' } },
        })),
      )
      .then(async (ok) => {
        if (!ok) return
        boxes.forEach((box) => {
          box.checked = false
        })
        await reload()
        setAddedGuids((prev) => new Set([...prev, ...guids]))
      })
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6">
      <div className="flex flex-wrap items-center gap-3 border-b border-line pb-3">
        <button type="button" onClick={(e) => toggleAll(e.currentTarget.form, true)} className="btn btn-ghost btn-xs">
          全選択
        </button>
        <button type="button" onClick={(e) => toggleAll(e.currentTarget.form, false)} className="btn btn-ghost btn-xs">
          全解除
        </button>
        <button type="submit" disabled={enqueue.sending} className="btn btn-primary">
          選択を録音
        </button>
      </div>

      <QueueAddNote state={enqueue} />

      <ul className="mt-2 divide-y divide-line">
        {items.map((it) => (
          <li key={it.guid} className="py-2.5 text-sm">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                name="guid"
                value={it.guid}
                disabled={!isSelectable(it)}
                className="mt-1 accent-accent"
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  {it.title}
                  {isRecording(it) ? (
                    <RecordingBadge state="recording" />
                  ) : isRecorded(it) ? (
                    <>
                      <RecordingBadge state="recorded" />
                      {isFileMissing(it) ? <span className="text-xs text-muted">ファイル無し</span> : null}
                    </>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  {it.ft}
                  {it.durationSec ? ` ・ ${formatDuration(it.durationSec)}` : ''}
                  {it.hasAudio ? '' : ' ・ 音声なし'}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </form>
  )
}
