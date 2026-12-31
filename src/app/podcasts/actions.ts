'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { addPodcast, deletePodcast, setRowOrder, updatePodcast } from '@/lib/db'
import { getDb } from '@/lib/server-db'

// 一括DLはDLキュー（/api/queue → queue-worker）へ移行。ここは登録/編集/削除のみ。

export async function addPodcastAction(formData: FormData): Promise<void> {
  const url = String(formData.get('url') ?? '')
  const name = String(formData.get('name') ?? '')
  if (url.trim()) addPodcast(getDb(), url, name)
  revalidatePath('/podcasts')
}

export async function updatePodcastAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  const ok = updatePodcast(getDb(), id, String(formData.get('url') ?? ''), String(formData.get('name') ?? ''))
  revalidatePath('/podcasts')
  revalidatePath(`/podcasts/${id}`)
  redirect(ok ? '/podcasts' : `/podcasts?edit=${id}&notice=duplicate`)
}

/** チェックした番組を登録から削除する。 */
export async function deletePodcastsAction(formData: FormData): Promise<void> {
  for (const id of formData.getAll('id').map(Number).filter(Number.isInteger)) deletePodcast(getDb(), id)
  revalidatePath('/podcasts')
}

/** 一覧の並べ替え（ドラッグ&ドロップ）。ids は画面の表示順。 */
export async function reorderPodcastsAction(ids: number[]): Promise<void> {
  setRowOrder(getDb(), 'podcasts', ids)
  revalidatePath('/podcasts')
}
