import { execFile } from 'node:child_process'
import { unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ReservationRow } from './db'
import { listReservations } from './db'
import type { DB } from './db'
import { logger } from './logger'
import { nhkRecordWindow, RADIKO_SAVE_DELAY_MS, stampToDate } from './record-run'
import { listScheduledTasks, type ScheduledTaskInfo, isSameFolder } from './scheduled-tasks'

// radiko は番組終了の直後にタイムフリーを保存するため、終了の 2 分後に起動するタスクも登録する。
// 移行前に作られた NHK の予約はリアルタイム録音のため、放送開始の 30 秒前に起動する。
// Windows タスクスケジューラに「一度だけ」実行するタスクを登録し、その時刻に record-one.ts を走らせる。
// この環境では実登録・実録音は検証できないため、時刻計算・XML生成の純ロジックを単体テストで固め、
// 実際の schtasks 呼び出しは best-effort（失敗は警告ログのみ・バッチは止めない）。

const execFileAsync = promisify(execFile)

/** 予約タスク名の接頭辞。このアプリ専用（他のタスクと名前が重ならないようにする）。 */
const TASK_PREFIX = 'hinaroku-res-'

/** 予約ID→タスク名。 */
export function taskName(id: number): string {
  return `${TASK_PREFIX}${id}`
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Date をタスクスケジューラの StartBoundary 形式（ローカル時刻・秒精度・TZ無し）に。 */
export function toTaskBoundary(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 単発起動タスクの XML を生成する（純関数）。StartBoundary は秒精度なので 指定の時刻ちょうどに起動できる。
 * EndBoundary＋DeleteExpiredTaskAfter で record-one が消し忘れても自動で片付く。
 */
export function buildTaskXml(params: {
  start: Date
  end: Date
  command: string
  args: string
  workingDir: string
}): string {
  const { start, end, command, args, workingDir } = params
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>hinaroku 予約録音</Description>
  </RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <StartBoundary>${toTaskBoundary(start)}</StartBoundary>
      <EndBoundary>${toTaskBoundary(new Date(end.getTime() + 3_600_000))}</EndBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <StartWhenAvailable>true</StartWhenAvailable>
    <AllowHardTerminate>true</AllowHardTerminate>
    <ExecutionTimeLimit>PT12H</ExecutionTimeLimit>
    <DeleteExpiredTaskAfter>PT2H</DeleteExpiredTaskAfter>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(command)}</Command>
      <Arguments>${escapeXml(args)}</Arguments>
      <WorkingDirectory>${escapeXml(workingDir)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`
}

/**
 * record-one を「ウィンドウ非表示」で起動するタスクの Command/Arguments を組み立てる（純関数）。
 * run-hidden.vbs が WshShell.Run(...,0) でウィンドウを出さないため、作業中・動画視聴中に
 * コンソールが出て邪魔にならない。cmd.exe を直接叩くと一瞬ウィンドウが出るのでこの経路にする。
 */
export function recordOneTaskCommand(cwd: string, id: number): { command: string; args: string } {
  const vbs = join(cwd, 'scripts', 'run-hidden.vbs')
  const recCmd = join(cwd, 'scripts', 'run-record-one.cmd')
  return { command: 'wscript.exe', args: `//B //Nologo "${vbs}" "${recCmd}" ${id}` }
}

/**
 * 既存の予約タスクに対してどうするかを決める（純関数）。
 * - keep: 同じ開始時刻で、今のフォルダを指すタスクが既にある → 作り直さない
 * - create: 無い、開始時刻が変わった、またはフォルダが違う → 作る（/F で置き換える）
 */
export function planReservationTask(
  task: Pick<ScheduledTaskInfo, 'startBoundary' | 'workingDir'> | undefined,
  expectedStart: string,
  folder: string,
): 'create' | 'keep' {
  const same = task && task.startBoundary.slice(0, 19) === expectedStart && isSameFolder(task.workingDir, folder)
  return same ? 'keep' : 'create'
}

/** 予約タスクを作る。成功で true。 */
async function createReservationTask(
  res: ReservationRow,
  win: { start: Date; end: Date },
  cwd: string,
): Promise<boolean> {
  const name = taskName(res.id)
  const { command, args } = recordOneTaskCommand(cwd, res.id)
  const xml = buildTaskXml({ start: win.start, end: win.end, command, args, workingDir: cwd })
  const xmlPath = join(tmpdir(), `${name}.xml`)
  try {
    // schtasks /XML は UTF-16LE を期待するため BOM 付き UTF-16LE で書く。
    await writeFile(xmlPath, '﻿' + xml, 'utf16le')
    await execFileAsync('schtasks', ['/Create', '/TN', name, '/XML', xmlPath, '/F'])
    logger.info(`予約タスク登録 ${name} @ ${toTaskBoundary(win.start)}「${res.title}」`)
    return true
  } catch (error) {
    logger.warn(
      `予約タスク登録に失敗（定期実行で録音します） ${name}`,
      error instanceof Error ? error.message : String(error),
    )
    return false
  } finally {
    await unlink(xmlPath).catch(() => {})
  }
}

/** タスクを登録する先の範囲。先の予約は、近づいてから定期実行が登録する。 */
const RADIKO_TASK_HORIZON_MS = 24 * 3_600_000

/** 予約の単発タスクを起動する時間帯（純関数）。タスクが要らない予約は null。 */
export function reservationTaskWindow(
  res: Pick<ReservationRow, 'source' | 'status' | 'ft' | 'to_time'>,
  now: Date,
): { start: Date; end: Date } | null {
  if (res.source === 'radiko') {
    // 放送中のライブ録音の間も、終了後の保存タスクは残す。
    if (res.status !== 'pending' && res.status !== 'recording') return null
    const end = stampToDate(res.to_time)
    if (!end) return null
    const at = new Date(end.getTime() + RADIKO_SAVE_DELAY_MS)
    const wait = at.getTime() - now.getTime()
    return wait > 0 && wait <= RADIKO_TASK_HORIZON_MS ? { start: at, end: at } : null
  }
  if (res.source !== 'nhk' || res.status !== 'pending') return null
  const win = nhkRecordWindow(res)
  // 起動時刻が過去（開始済み/直前）ならタスク化しない。放送中に走るポーリングに任せる。
  return win && win.start.getTime() > now.getTime() ? win : null
}

/**
 * 予約の一覧のうち、これから放送されるものに単発起動タスクを登録する。新しく作った件数を返す。
 * 既存の予約タスクは最初に 1 回だけ一覧し、同じ開始時刻のタスクは作り直さない（外部プロセスの起動を減らす）。
 * 一覧の取得に失敗したときは、すべて作る（/F で置き換えるので結果は同じ）。
 */
async function scheduleReservations(reservations: readonly ReservationRow[], now: Date): Promise<number> {
  const targets = reservations.flatMap((res) => {
    const win = reservationTaskWindow(res, now)
    return win ? [{ res, win }] : []
  })
  if (targets.length === 0) return 0

  let existing = new Map<string, ScheduledTaskInfo>()
  try {
    existing = new Map((await listScheduledTasks(`${TASK_PREFIX}*`)).map((t) => [t.name.toLowerCase(), t]))
  } catch (error) {
    logger.warn(
      '予約タスクの一覧を取得できないため、すべて登録し直します',
      error instanceof Error ? error.message : String(error),
    )
  }

  const cwd = process.cwd()
  let scheduled = 0
  for (const { res, win } of targets) {
    const plan = planReservationTask(existing.get(taskName(res.id).toLowerCase()), toTaskBoundary(win.start), cwd)
    if (plan === 'keep') continue
    if (await createReservationTask(res, win, cwd)) scheduled++
  }
  return scheduled
}

/** 予約1件の単発タスクを登録する（best-effort）。新しく登録したら true。 */
export async function scheduleReservation(res: ReservationRow, now: Date = new Date()): Promise<boolean> {
  return (await scheduleReservations([res], now)) > 0
}

/** 予約タスクを削除する（record-one が録音後に片付ける。キャンセル時にも呼ぶ。best-effort）。 */
export async function unscheduleReservation(id: number): Promise<void> {
  try {
    await execFileAsync('schtasks', ['/Delete', '/TN', taskName(id), '/F'])
  } catch {
    // 既に無い/失効済みなら無視。EndBoundary+DeleteExpiredTaskAfter でも自動削除される。
  }
}

/**
 * これから保存する予約に単発起動タスクを登録する。新しく作った件数を返す。
 * バッチ・キーワード登録・単発予約の後に呼ぶ。
 */
export async function scheduleReservationTasks(db: DB, now: Date = new Date()): Promise<number> {
  return scheduleReservations(listReservations(db), now)
}
