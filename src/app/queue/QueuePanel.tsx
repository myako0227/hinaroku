'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import { DOWNLOAD_KIND_LABELS, type QueueItemView, PODCAST_PROGRESS_UNIT } from '@/lib/queue-types'
import { ClearHistoryButton } from './ClearHistoryButton'

// サーバ側ダウンロードキューのライブ表示。1.5 秒間隔で /api/queue をポーリングする。
// キューの実行はサーバの常駐ワーカーが行うため、このページを閉じても処理は続く。
// React Compiler 前提のため手動メモ化（useCallback 等）はしない。

const POLL_MS = 1500
const SERVER_REFRESH_MS = 10_000
/** radiko の録音中は、進み具合が見えるように短い間隔で読み直す。 */
const RECORDING_REFRESH_MS = 2000

function StatusBadge({ status }: { status: QueueItemView['status'] }) {
  const map: Record<QueueItemView['status'], string> = {
    pending: 'bg-black/5 text-muted',
    running: 'bg-accent/15 text-accent',
    done: 'bg-emerald-500/10 text-emerald-700',
    error: 'bg-red-500/10 text-alert',
    canceled: 'bg-black/5 text-muted',
  }
  const label: Record<QueueItemView['status'], string> = {
    pending: '録音待ち',
    running: '録音中',
    done: '完了',
    error: '失敗',
    canceled: 'キャンセル',
  }
  return <span className={`badge shrink-0 ${map[status]}`}>{label[status]}</span>
}

async function manage(action: string, id?: number): Promise<void> {
  await fetch('/api/queue/manage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, id }),
  })
}

function Row({ item, onChanged }: { item: QueueItemView; onChanged: () => void }) {
  // manage の失敗（サーバ停止等）でも onChanged（再読込）は必ず走らせる。
  // 実状は次のポーリングでも同期されるので、ここでは個別のエラー表示はしない。
  const act = (action: string): void => {
    void manage(action, item.id).finally(onChanged)
  }
  // 区切りが 1 つ以下の録音は、割合が分からない。
  const counted = item.total > 1
  const pct = counted ? Math.round((item.done / item.total) * 100) : 0
  // ポッドキャストは件数で出す。1 件だけなら割合だけにする。
  const unit = item.kind === 'podcast' ? PODCAST_PROGRESS_UNIT : 1
  const count = item.total / unit
  return (
    <li className="py-3 text-sm">
      <div className="flex items-start gap-2">
        {/* 失敗は欄の見出し、録音中は進捗の表示で分かるので、行には出さない。 */}
        {item.status === 'pending' || item.status === 'canceled' ? <StatusBadge status={item.status} /> : null}
        <span className="badge shrink-0 bg-black/5 text-muted">{DOWNLOAD_KIND_LABELS[item.kind]}</span>
        <span className="min-w-0 flex-1 break-words">
          {item.show ? <span className="mr-2 text-muted">{item.show}</span> : null}
          <span className="font-medium">{item.label || `#${item.id}`}</span>
        </span>
        <span className="shrink-0">
          {item.status === 'canceled' ? (
            <button type="button" onClick={() => act('restore')} className="btn btn-ghost btn-xs">
              {item.message === 'running' ? '録音中に戻す' : '録音待ちに戻す'}
            </button>
          ) : null}
          {item.status === 'error' ? (
            <button type="button" onClick={() => act('retry')} className="btn btn-ghost btn-xs">
              再試行
            </button>
          ) : null}
          {item.status === 'pending' ? (
            <button type="button" onClick={() => act('cancel')} className="btn btn-ghost btn-xs">
              キャンセル
            </button>
          ) : null}
          {item.status === 'running' ? (
            <button type="button" onClick={() => act('cancel')} className="btn btn-ghost btn-xs">
              キャンセル
            </button>
          ) : null}
        </span>
      </div>

      {item.status === 'running' ? (
        <div className="mt-1">
          <div className="flex justify-between text-xs text-muted ">
            <span>{counted ? `${pct}%` : '録音中…'}</span>
            {counted && count > 1 ? (
              <span className="tabular-nums">
                {Math.floor(item.done / unit)} / {count}
              </span>
            ) : null}
          </div>
          <div className="progress-track mt-1">
            <div className="progress-bar" style={{ width: counted ? `${pct}%` : '15%' }} />
          </div>
        </div>
      ) : null}

      {item.status === 'done' && item.message ? (
        <p className="mt-1 break-all text-xs text-emerald-700">{item.message}</p>
      ) : null}
      {item.status === 'error' && item.message ? (
        <p className="mt-1 break-all text-xs text-alert">{item.message}</p>
      ) : null}
      {item.status === 'pending' && item.message ? (
        <p className="mt-1 break-all text-xs text-muted">{item.message}</p>
      ) : null}
    </li>
  )
}

function FinishedSection({
  title,
  items,
  onChanged,
  extra,
  extraCount = 0,
  headerAction,
}: {
  title: string
  items: readonly QueueItemView[]
  onChanged: () => void
  extra?: ReactNode
  extraCount?: number
  /** 見出しの右に置く操作。 */
  headerAction?: ReactNode
}) {
  return (
    <section className="mt-6">
      <div className="flex items-center gap-3">
        <h2 className="section-title">{title}</h2>
        {headerAction}
      </div>
      {items.length === 0 && extraCount === 0 ? (
        <p className="mt-2 text-sm text-muted">{title}の記録はまだありません。</p>
      ) : (
        <ul className="card mt-2 divide-y divide-line px-4">
          {items.map((i) => (
            <Row key={i.id} item={i} onChanged={onChanged} />
          ))}
          {extra}
        </ul>
      )}
    </section>
  )
}

/** history は完了した録音の一覧（サーバ側で描画する）。 */
export function QueuePanel({
  history,
  failures,
  failureCount,
  recordings,
  recordingCount,
  waitingCount,
  canceledCount,
}: {
  history: ReactNode
  /** radiko の録音に失敗した予約の行（サーバ側で描画する）。 */
  failures: ReactNode
  failureCount: number
  /** radiko の録音中の行（サーバ側で描画する）。 */
  recordings: ReactNode
  recordingCount: number
  /** radiko の録音待ちの件数（行は recordings に含まれる）。 */
  waitingCount: number
  /** radiko のキャンセルした録音の件数（行は recordings に含まれる）。 */
  canceledCount: number
}) {
  const router = useRouter()
  const [items, setItems] = useState<QueueItemView[] | null>(null)
  const [fetchError, setFetchError] = useState('')
  // 操作（再試行/取消/掃除）直後に即時再読込させるトリガ。effect を張り直して初回読込を走らせる。
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const res = await fetch('/api/queue', { cache: 'no-store' })
        const data = (await res.json()) as { items?: QueueItemView[] }
        if (!alive) return
        setItems(data.items ?? [])
        setFetchError('')
      } catch (e) {
        if (!alive) return
        setFetchError(e instanceof Error ? e.message : String(e))
      }
    }
    // 初回読込はマクロタスクに逃がす（effect 本体での同期 setState を避ける react-hooks 規約）。
    const initial = setTimeout(() => void load(), 0)
    const timer = setInterval(() => void load(), POLL_MS)
    return () => {
      alive = false
      clearTimeout(initial)
      clearInterval(timer)
    }
  }, [tick])

  const doneCount = items?.filter((i) => i.status === 'done').length ?? 0
  useEffect(() => {
    if (doneCount > 0) router.refresh()
  }, [doneCount, router])

  // radiko の録音はキューを通らないので、サーバ側の一覧を定期的に読み直す。
  const refreshMs = recordingCount > 0 ? RECORDING_REFRESH_MS : SERVER_REFRESH_MS
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), refreshMs)
    return () => clearInterval(timer)
  }, [router, refreshMs])

  const refresh = (): void => setTick((t) => t + 1)

  if (items === null) {
    return <p className="mt-6 text-sm text-muted">{fetchError ? `取得に失敗: ${fetchError}` : '読み込み中…'}</p>
  }

  // 一覧は id 降順で届く。処理順（古い順）で「実行中→待機」を上に、完了/失敗は新しい順で下に。
  const active = items.filter((i) => i.status === 'running' || i.status === 'pending').sort((a, b) => a.id - b.id)
  const canceled = items.filter((i) => i.status === 'canceled').sort((a, b) => a.id - b.id)
  const finished = items.filter((i) => i.status === 'done' || i.status === 'error')
  const failed = finished.filter((i) => i.status === 'error')
  const errorCount = failed.length

  return (
    <div className="mt-6">
      {fetchError ? <p className="text-xs text-alert">更新失敗: {fetchError}</p> : null}

      <section className="mt-4">
        <div className="flex items-center gap-3">
          <h2 className="section-title">録音中</h2>
          <span className="text-sm text-muted tabular-nums">{active.length + recordingCount + waitingCount} 件</span>
          {canceled.length + canceledCount > 0 ? (
            <ClearHistoryButton action="clearCanceled" label="キャンセルを削除" onCleared={refresh} />
          ) : null}
        </div>
        {active.length + canceled.length + recordingCount + waitingCount + canceledCount === 0 ? (
          <div className="empty-state mt-2">
            <p>録音中の番組はありません。</p>
          </div>
        ) : (
          <ul className="card mt-2 divide-y divide-line px-4">
            {recordings}
            {[...active, ...canceled].map((i) => (
              <Row key={i.id} item={i} onChanged={refresh} />
            ))}
          </ul>
        )}
      </section>

      <FinishedSection
        title="失敗"
        items={failed}
        onChanged={refresh}
        extra={failures}
        extraCount={failureCount}
        headerAction={
          <>
            <span className="text-sm text-muted tabular-nums">{errorCount + failureCount} 件</span>
            {errorCount + failureCount > 0 ? (
              <ClearHistoryButton action="clearFailed" label="失敗履歴を削除" onCleared={refresh} />
            ) : null}
            {errorCount > 0 ? (
              <button
                type="button"
                onClick={() => void manage('retryAll').finally(refresh)}
                className="btn btn-ghost btn-xs"
              >
                失敗をすべて再試行（{errorCount}件）
              </button>
            ) : null}
          </>
        }
      />
      {history}
    </div>
  )
}
