import { describe, expect, it } from 'vitest'
import { claimReservation, listReservations, openDb, upsertReservation } from './db'
import { nhkRecordWindow } from './record-run'
import { buildTaskXml, planReservationTask, recordOneTaskCommand, taskName, toTaskBoundary } from './scheduler'

describe('planReservationTask（予約タスクを作るか）', () => {
  it('別のフォルダを指すタスクは作り直す', () => {
    const task = { startBoundary: '2026-07-11T04:59:30', workingDir: 'C:\\old' }
    expect(planReservationTask(task, '2026-07-11T04:59:30', 'C:\\app')).toBe('create')
  })

  it('無ければ作る', () => {
    expect(planReservationTask(undefined, '2026-07-11T04:59:30', 'C:\\app')).toBe('create')
  })
  it('同じ開始時刻のタスクがあれば作り直さない（タイムゾーン付きの表記も同じとみなす）', () => {
    expect(
      planReservationTask(
        { startBoundary: '2026-07-11T04:59:30', workingDir: 'C:\\app' },
        '2026-07-11T04:59:30',
        'C:\\app',
      ),
    ).toBe('keep')
    expect(
      planReservationTask(
        { startBoundary: '2026-07-11T04:59:30+09:00', workingDir: 'C:\\app' },
        '2026-07-11T04:59:30',
        'C:\\app',
      ),
    ).toBe('keep')
  })
  it('開始時刻が変わったら作り直す', () => {
    expect(
      planReservationTask(
        { startBoundary: '2026-07-11T04:59:30', workingDir: 'C:\\app' },
        '2026-07-11T05:29:30',
        'C:\\app',
      ),
    ).toBe('create')
  })
})

describe('nhkRecordWindow（NHK ±30秒バッファ）', () => {
  it('開始=ft-30秒、終了=to+30秒、長さ=放送尺+60秒', () => {
    const win = nhkRecordWindow({ ft: '20260711050000', to_time: '20260711060000' })
    if (!win) throw new Error('win must not be null')
    expect(toTaskBoundary(win.start)).toBe('2026-07-11T04:59:30')
    expect(toTaskBoundary(win.end)).toBe('2026-07-11T06:00:30')
    expect(win.durationSec).toBe(3600 + 60)
  })

  it('不正な ft/to は null', () => {
    expect(nhkRecordWindow({ ft: '', to_time: '' })).toBeNull()
  })
})

describe('buildTaskXml / taskName', () => {
  it('StartBoundary に秒精度の予約時刻を入れ、Arguments の特殊文字をエスケープする', () => {
    const xml = buildTaskXml({
      start: new Date(2026, 6, 11, 4, 59, 30),
      end: new Date(2026, 6, 11, 6, 0, 30),
      command: 'cmd.exe',
      args: '/c npx tsx src/record-one.ts 12 & echo <x>',
      workingDir: 'C:\\apps\\hinaroku',
    })
    expect(xml).toContain('<StartBoundary>2026-07-11T04:59:30</StartBoundary>')
    expect(xml).toContain('&amp;') // & がエスケープされる
    expect(xml).toContain('&lt;x&gt;') // <x> がエスケープされる
    expect(xml).toContain('<Command>cmd.exe</Command>')
  })

  it('taskName は予約IDから決まる', () => {
    expect(taskName(12)).toBe('hinaroku-res-12')
  })
})

describe('recordOneTaskCommand（ウィンドウ非表示の起動配線）', () => {
  it('wscript //B で run-hidden.vbs → run-record-one.cmd <id> を起動する', () => {
    const { command, args } = recordOneTaskCommand('C:\\apps\\hinaroku', 12)
    expect(command).toBe('wscript.exe')
    expect(args).toContain('//B //Nologo')
    expect(args).toContain('run-hidden.vbs')
    expect(args).toContain('run-record-one.cmd')
    expect(args).toMatch(/ 12$/)
  })
})

describe('claimReservation（二重録音防止ロック）', () => {
  it('最初の確保だけ成功し、2回目は失敗する（recording に遷移）', () => {
    const db = openDb(':memory:')
    upsertReservation(db, {
      source: 'nhk',
      stationId: 'r1',
      stationName: 'NHK',
      areaId: '',
      programId: '',
      title: 'テスト',
      ft: '20260711050000',
      toTime: '20260711060000',
      url: '',
      matchedKeyword: 'x',
      matchedField: '',
    })
    const id = listReservations(db)[0].id
    expect(claimReservation(db, id)).toBe(true)
    expect(claimReservation(db, id)).toBe(false)
    expect(listReservations(db)[0].status).toBe('recording')
    db.close()
  })
})
