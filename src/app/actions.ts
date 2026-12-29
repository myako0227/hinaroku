'use server'

import { copyableFiles, copyFilesTo } from '@/lib/copy-files'
import { getRecordedPath } from '@/lib/db'
import { pickFolder } from '@/lib/folder-picker'
import { logger } from '@/lib/logger'
import { getDb } from '@/lib/server-db'

/**
 * ホームと録音履歴で選んだ録音を、フォルダを選んでコピーする。パスは画面から受け取らず、記録から引く。
 * 返すのは知らせる文（うまくいったときと、フォルダを選ばなかったときは空）。
 */
export async function copyRecordedFilesAction(_previous: string, formData: FormData): Promise<string> {
  const ids = formData.getAll('id').map(Number).filter(Number.isInteger)
  if (ids.length === 0) return 'コピー対象をチェックしてください。'
  const db = getDb()
  const files = copyableFiles(ids.map((id) => getRecordedPath(db, id)))
  if (files.length === 0) return 'ファイルが見つからないため、コピーできません。'
  const dir = await pickFolder('コピー先のフォルダ')
  if (!dir) return ''
  try {
    await copyFilesTo(dir, files)
  } catch (error) {
    logger.error('録音をコピーできません', error instanceof Error ? error.message : String(error))
    return 'コピーできませんでした。'
  }
  const missing = ids.length - files.length
  return missing > 0 ? `${missing} 件はファイルが見つからないため、コピーできませんでした。` : ''
}
