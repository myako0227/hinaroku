import { describe, expect, it } from 'vitest'
import { queueHeading } from './queue-view'

const name = (id: number): string => (id === 2 ? '表示名' : '')

describe('queueHeading', () => {
  it('ポッドキャストは表示名と回のタイトルを出す', () => {
    const payload = JSON.stringify({ podcastId: 2, guids: ['a', 'b'], titles: { a: '回1', b: '回2', c: '回3' } })
    expect(queueHeading({ kind: 'podcast', label: '2件', payload }, name)).toEqual({
      show: '表示名',
      label: '回1、回2',
    })
  })

  it('タイトルが無い項目と聴き逃しは、追加時の名前のまま', () => {
    const payload = JSON.stringify({ podcastId: 2, guids: ['a'] })
    expect(queueHeading({ kind: 'podcast', label: '1件', payload }, name).label).toBe('1件')
    expect(queueHeading({ kind: 'nhk-ondemand', label: '番組', payload: '{}' }, name)).toEqual({
      show: '',
      label: '番組',
    })
  })
})
