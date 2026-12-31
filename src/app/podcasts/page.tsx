import { PendingButton } from '@/app/_components/PendingButton'
import Link from 'next/link'
import { CheckedSave } from '@/app/_preset/CheckedSave'
import { PresetResult } from '@/app/_preset/PresetResult'
import { SelectAll } from '@/app/_components/SelectAll'
import { DeletePodcasts } from './DeletePodcasts'
import { SectionTabs } from '@/app/_components/SectionTabs'
import { SortableList } from '@/app/_components/SortableList'
import { listPodcasts } from '@/lib/db'
import { presetOptions } from '@/lib/preset'
import { HTTP_URL } from '@/lib/preset-format'
import { getDb } from '@/lib/server-db'
import { addPodcastAction, reorderPodcastsAction, updatePodcastAction } from './actions'

export const dynamic = 'force-dynamic'

export default async function PodcastsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; notice?: string; preset?: string }>
}) {
  const { edit, notice, preset } = await searchParams
  const podcasts = listPodcasts(getDb())

  return (
    <main className="w-full max-w-3xl px-5 py-10">
      <SectionTabs group="podcasts" current="/podcasts" />
      <h1 className="page-title">ポッドキャスト</h1>

      <div className="card mt-5 p-4">
        <form action={addPodcastAction} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="field-label">フィード・チャンネル URL</span>
            <input
              name="url"
              required
              placeholder="ポッドキャストの番組URLを貼り付け"
              className="input w-96 max-w-full"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="field-label">表示名（任意）</span>
            <input name="name" className="input w-48" />
          </label>
          <PendingButton label="登録" pendingLabel="登録中…" className="btn btn-primary" />
        </form>
      </div>

      <PresetResult kind="podcasts" result={preset} />

      {podcasts.length === 0 ? (
        <div className="empty-state mt-6">
          <p>まだ番組が登録されていません。</p>
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-start gap-x-3 gap-y-2">
            <SelectAll name="podcastId" />
            <DeletePodcasts />
            <CheckedSave
              kind="podcasts"
              checkboxName="podcastId"
              items={podcasts
                .filter((p) => HTTP_URL.test(p.url))
                .map((p) => ({ id: p.id, item: { url: p.url, name: p.name } }))}
              presets={presetOptions('podcasts')}
            />
          </div>
          <SortableList
            className="mt-3 space-y-2.5"
            itemClassName="card flex items-center gap-3 p-4"
            onReorder={reorderPodcastsAction}
            items={podcasts.map((p) => ({
              id: p.id,
              content:
                Number(edit) === p.id ? (
                  <form action={updatePodcastAction} className="min-w-0 flex-1 space-y-3">
                    <input type="hidden" name="id" value={p.id} />
                    <label className="block">
                      <span className="field-label">フィード・チャンネル URL</span>
                      <input name="url" required defaultValue={p.url} className="input mt-1 w-full" />
                    </label>
                    <label className="block">
                      <span className="field-label">表示名（任意）</span>
                      <input name="name" defaultValue={p.name} className="input mt-1 w-full" />
                    </label>
                    {notice === 'duplicate' ? (
                      <p className="text-sm text-alert">この URL は別の番組で登録されています。</p>
                    ) : null}
                    <div className="flex gap-2">
                      <PendingButton label="保存" pendingLabel="保存中…" className="btn btn-primary btn-xs" />
                      <Link href="/podcasts" className="btn btn-ghost btn-xs">
                        キャンセル
                      </Link>
                    </div>
                  </form>
                ) : (
                  <>
                    <input
                      type="checkbox"
                      name="podcastId"
                      value={p.id}
                      aria-label={`${p.name || p.url}を選択`}
                      className="size-4 shrink-0 accent-accent"
                    />
                    <Link href={`/podcasts/${p.id}`} className="min-w-0 flex-1 transition-colors hover:text-accent">
                      <span className="block truncate font-medium">{p.name || p.url}</span>
                      {p.name ? <span className="block truncate text-xs text-muted">{p.url}</span> : null}
                    </Link>
                    <Link href={`/podcasts?edit=${p.id}`} className="btn btn-ghost btn-xs shrink-0">
                      編集
                    </Link>
                  </>
                ),
            }))}
          />
        </>
      )}
    </main>
  )
}
