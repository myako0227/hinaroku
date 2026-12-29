import { expect, it } from 'vitest'
import { chooseProgramStations, filterProgramStations } from './program-station-policy'
import type { Program } from './types'

function program(stationId: string, areaId = '', ft = '20260927050000', title = '番組X'): Program {
  return {
    source: 'radiko',
    stationId,
    stationName: stationId,
    areaId,
    programId: '',
    ft,
    to: '20260927060000',
    durationSec: 3600,
    title,
    performersText: '',
    description: '',
    info: '',
    performers: [],
  }
}

it('同名番組は放送日時が異なっても関東局に絞り、その局の毎回の放送は残す', () => {
  const hits = [
    program('MBS', 'JP27', '20260928170000'),
    program('TBS', 'JP13', '20260928050000'),
    program('ABC', 'JP27', '20260929050000'),
    program('TBS', 'JP13', '20261005050000'),
    program('MBS', 'JP27', '20260927070000', '別番組'),
  ].map((p) => ({ program: p }))
  expect(filterProgramStations(hits).map((h) => [h.program.stationId, h.program.title])).toEqual([
    ['TBS', '番組X'],
    ['TBS', '番組X'],
    ['MBS', '別番組'],
  ])
})

it('関東1都6県の局と、局カタログで補った局を優先する', () => {
  for (const areaId of ['JP8', 'JP9', 'JP08', 'JP09', 'JP10', 'JP11', 'JP12', 'JP13', 'JP14']) {
    expect(chooseProgramStations([program('AAA', 'JP27'), program('ZZZ', areaId)])[0].stationKey).toBe('radiko:ZZZ')
  }
  expect(chooseProgramStations([program('AAA'), program('ZZZ')], [], ['ZZZ'])[0].stationKey).toBe('radiko:ZZZ')
})

it('関東に放送がなければ取得順・放送日時によらず優先局を選ぶ。不在の週だけ代替局を選ぶ', () => {
  const first = [program('MBS', 'JP27'), program('ABC', 'JP27', '20260929050000')]
  const fixed = chooseProgramStations(first)
  expect(fixed).toEqual(chooseProgramStations([...first].reverse()))
  expect(fixed[0].stationKey).toBe('radiko:ABC')
  const nextWeek = [program('MBS', 'JP27', '20261004050000'), program('TBS', 'JP13', '20261004060000')]
  expect(
    filterProgramStations(
      nextWeek.map((p) => ({ program: p })),
      fixed,
    ).map((hit) => hit.program.stationId),
  ).toEqual(['TBS'])
  expect(fixed[0].stationKey).toBe('radiko:ABC')
})

it('空の番組名同士は別番組を誤ってまとめない', () => {
  const hits = [program('MBS', '', undefined, ''), program('TBS', '', undefined, '')].map((p) => ({ program: p }))
  expect(filterProgramStations(hits)).toHaveLength(2)
})
