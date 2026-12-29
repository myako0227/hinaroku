import { getSetting, setSetting, type DB } from './db'

const SETUP_COMPLETED_KEY = 'setup_completed'

/** 初期設定ウィザードを最後まで終えたか。終えるまではホームに「初期設定」を出す。 */
export function isSetupCompleted(db: DB): boolean {
  return getSetting(db, SETUP_COMPLETED_KEY) === '1'
}

export function markSetupCompleted(db: DB): void {
  setSetting(db, SETUP_COMPLETED_KEY, '1')
}
