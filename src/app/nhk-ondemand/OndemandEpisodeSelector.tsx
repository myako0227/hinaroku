'use client'

import { type FormEvent } from 'react'
import { useEnqueue } from '../_queue/enqueue'
import { QueueAddNote } from '../_queue/QueueAddNote'
import { useDownloadState } from '../_queue/useDownloadState'
import { RecordingBadge } from '../_components/RecordingBadge'

export interface OndemandEpisodeItem {
  id: string
  title: string
  subTitle: string
  onairDate: string
  closedAt: string
  streamUrl: string
  broadcastAt: string
  downloaded: boolean
  /** キューの待機中・実行中にある */
  queued: boolean
}

/** 未録音のチェックボックスを一括で切り替える。 */
function toggleAll(form: HTMLFormElement | null, checked: boolean): void {
  if (!form) return
  form.querySelectorAll<HTMLInputElement>('input[name="ep"]:not(:disabled)').forEach((c) => {
    c.checked = checked
  })
}

export function OndemandEpisodeSelector({
  items,
  seriesTitle,
  stationName,
}: {
  items: readonly OndemandEpisodeItem[]
  seriesTitle: string
  stationName: string
}) {
  const enqueue = useEnqueue()

  const { state, reload } = useDownloadState()
  const isRecording = (it: OndemandEpisodeItem): boolean =>
    state ? state.queued.includes(`nhk-ondemand|${it.id}`) : it.queued
  const isRecorded = (it: OndemandEpisodeItem): boolean =>
    it.downloaded || Boolean(state?.['nhk-ondemand'].includes(it.id))

  function handleSubmit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault()
    const form = e.currentTarget
    const boxes = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="ep"]:checked:not(:disabled)'))
    const selected = boxes
      .map((box) => items.find((x) => x.id === box.value))
      .filter((it): it is OndemandEpisodeItem => it !== undefined)
    if (selected.length === 0) {
      enqueue.warn('録音対象をチェックして下さい。')
      return
    }
    void enqueue
      .add(
        selected.map((it) => ({
          kind: 'nhk-ondemand' as const,
          label: it.title || it.id,
          payload: {
            streamUrl: it.streamUrl,
            title: it.title,
            episodeId: it.id,
            seriesTitle,
            stationName,
            broadcastAt: it.broadcastAt,
          },
        })),
      )
      .then(async (ok) => {
        if (!ok) return
        boxes.forEach((box) => {
          box.checked = false
        })
        await reload()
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
        {items.map((it) => {
          const recording = isRecording(it)
          const recorded = isRecorded(it)
          return (
            <li key={it.id} className="py-2.5 text-sm">
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  name="ep"
                  value={it.id}
                  disabled={recording || recorded}
                  className="mt-1 accent-accent"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    {it.title || '(無題)'}
                    {recorded ? (
                      <RecordingBadge state="recorded" />
                    ) : recording ? (
                      <RecordingBadge state="recording" />
                    ) : null}
                  </span>
                  {it.subTitle ? <span className="mt-0.5 block truncate text-xs text-muted">{it.subTitle}</span> : null}
                  <span className="mt-0.5 block text-xs text-muted">
                    {it.onairDate}
                    {it.closedAt ? ` ・ ${it.closedAt}` : ''}
                  </span>
                </span>
              </label>
            </li>
          )
        })}
      </ul>
    </form>
  )
}
