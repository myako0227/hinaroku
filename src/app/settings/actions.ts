'use server'

import { currentRadikoPlan } from '@/app/guide/plan'
import { syncStationLimit } from '@/lib/listenable'
import { isRadikoPlan, planForLogin } from '@/lib/radiko-plan'
import { checkRadikoLogin } from '@/lib/radiko-login'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { loadSecrets, saveRadikoCredentials } from '@/lib/config'
import { setOutputDir, setSavedRadikoPlan, getSavedRadikoPlan } from '@/lib/db'
import { markSetupCompleted } from '@/lib/initial-state'
import { pickFolder } from '@/lib/folder-picker'
import { logger } from '@/lib/logger'
import { getDb } from '@/lib/server-db'
import { updateReservations } from '@/lib/update-reservations'

/** 録音できる局が変わるので、画面を返したあとに番組表の取得と予約をやり直す。 */
function updateReservationsLater(): void {
  after(() => updateReservations(getDb()))
}

/** 保存先をフォルダ選択ダイアログで選ぶ。設定は「保存」を押すまで変えない。 */
export async function pickOutputDirAction(current: string): Promise<string> {
  return pickFolder('録音の保存先フォルダ', String(current))
}

/** 録音/DL の保存先フォルダを設定する（空文字なら config.yaml の output_dir にフォールバック）。 */
export async function setOutputDirAction(formData: FormData): Promise<void> {
  const dir = String(formData.get('output_dir') ?? '')
  setOutputDir(getDb(), dir)
  revalidatePath('/settings')
  if (formData.get('from') === 'initial') redirect('/start?step=account')
}

/** 保存済みのメールアドレス。読めなければ空。 */
function savedRadikoMail(): string {
  try {
    return loadSecrets().radiko.mail
  } catch {
    return ''
  }
}

/**
 * 設定画面の「保存」。保存先と契約プランを保存し、会員の入力か保存済みの認証情報があれば、
 * 「会員確認をする」と同じくログインも確認する。
 */
export async function saveSettingsAction(formData: FormData): Promise<void> {
  const db = getDb()
  setOutputDir(db, String(formData.get('output_dir') ?? ''))
  // 画面に出していたプラン。ログインの確認でプランが変わるので、その前に覚える。
  const shown = currentRadikoPlan(db)
  const mail = String(formData.get('mail') ?? '').trim()
  const password = String(formData.get('password') ?? '')
  const changed = password !== '' || mail !== savedRadikoMail()
  const checked = mail || password ? await saveCheckedCredentials(mail, password) : null
  // 「会員確認が完了しました」は、メールアドレスかパスワードを変えたときだけ出す。
  const result = checked === 'ok' && !changed ? null : checked
  // プランの欄は、選び直したときだけ反映する（変えていなければ、ログインの確認の結果を残す）。
  const plan = String(formData.get('plan') ?? '')
  if (isRadikoPlan(plan) && plan !== shown) {
    setSavedRadikoPlan(db, plan)
    await syncStationLimit(db)
    updateReservationsLater()
  }
  revalidatePath('/settings')
  revalidatePath('/guide')
  redirect(`/settings?saved=1${result ? `&radiko=${result}` : ''}`)
}

/** 初期設定ウィザードの最後の手順をスキップして終える。 */
export async function completeSetupAction(): Promise<void> {
  markSetupCompleted(getDb())
  revalidatePath('/')
  redirect('/settings')
}

export async function setRadikoPlanAction(formData: FormData): Promise<void> {
  const plan = String(formData.get('plan') ?? '')
  if (!isRadikoPlan(plan)) return
  setSavedRadikoPlan(getDb(), plan)
  await syncStationLimit(getDb())
  updateReservationsLater()
  revalidatePath('/settings')
  revalidatePath('/guide')
  if (formData.get('from') === 'initial') {
    markSetupCompleted(getDb())
    redirect('/settings')
  }
}

/** radiko 有料会員の認証情報を保存する（secrets.yaml）。パスワード欄が空なら保存済みを残す。 */
export async function saveRadikoCredentialsAction(formData: FormData): Promise<void> {
  const mail = String(formData.get('mail') ?? '')
  const password = String(formData.get('password') ?? '')
  const result = await saveCheckedCredentials(mail.trim(), password)
  revalidatePath('/settings')
  revalidatePath('/guide')
  // 初期設定で確認できたら設定画面へ移る。できなければ、初期設定に残して直せるようにする。
  if (formData.get('from') === 'initial' && result === 'ok') markSetupCompleted(getDb())
  const back = formData.get('from') === 'initial' && result !== 'ok' ? '/start?step=account&' : '/settings?'
  redirect(`${back}radiko=${result}`)
}

/** ログインできたときだけ認証情報を保存し、エリアフリーの有無をプランに反映する。 */
async function saveCheckedCredentials(mail: string, password: string): Promise<'ok' | 'ng' | 'error'> {
  try {
    const secret = password || loadSecrets().radiko.password
    if (!mail || !secret) return 'ng'
    const login = await checkRadikoLogin(mail, secret)
    if (!login) return 'ng'
    saveRadikoCredentials({ mail, password })
    const db = getDb()
    setSavedRadikoPlan(db, planForLogin(getSavedRadikoPlan(db), login.areaFree))
    await syncStationLimit(db)
    updateReservationsLater()
    logger.info('radiko ログインを確認', { areaFree: login.areaFree })
    return 'ok'
  } catch (error) {
    logger.error('radiko 認証情報の確認に失敗しました', {
      message: error instanceof Error ? error.message : String(error),
    })
    return 'error'
  }
}

/** radiko 有料会員の認証情報を削除する（録音時はプレミアム無しの扱いになる）。 */
export async function clearRadikoCredentialsAction(): Promise<void> {
  try {
    saveRadikoCredentials({ mail: '', password: '' })
    await syncStationLimit(getDb())
    updateReservationsLater()
  } catch (error) {
    logger.error('radiko 認証情報の削除に失敗しました', {
      message: error instanceof Error ? error.message : String(error),
    })
  }
  revalidatePath('/settings')
  // 直前の確認結果を消すために、開き直す。
  redirect('/settings')
}
