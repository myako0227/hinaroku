'use server'

import { revalidatePath } from 'next/cache'
import { addKeyword, deleteKeyword, updateKeyword } from '@/lib/db'
import { getDb } from '@/lib/server-db'

export async function createKeywordAction(formData: FormData): Promise<void> {
  const keyword = String(formData.get('keyword') ?? '').trim()
  if (!keyword) return
  addKeyword(getDb(), keyword)
  revalidatePath('/')
}

export async function deleteKeywordAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  deleteKeyword(getDb(), id)
  revalidatePath('/')
}

export async function toggleKeywordAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  const enabled = formData.get('enabled') === '1'
  updateKeyword(getDb(), id, { enabled })
  revalidatePath('/')
}
