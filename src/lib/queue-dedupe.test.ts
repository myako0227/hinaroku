import { describe, expect, test } from 'vitest'
import { queuedKeys, withoutQueued } from './queue-dedupe'

const nhk = (episodeId: string) => ({ kind: 'nhk-ondemand' as const, label: 'a', payload: { episodeId } })
const podcast = (podcastId: number, guids: string[]) => ({
  kind: 'podcast' as const,
  label: `選択エピソード ${guids.length}件`,
  payload: { podcastId, guids },
})

describe('withoutQueued', () => {
  test('待機中の回は追加しない', () => {
    expect(withoutQueued(nhk('e1'), queuedKeys([nhk('e1')]))).toBeNull()
    expect(withoutQueued(nhk('e2'), queuedKeys([nhk('e1')]))).toEqual(nhk('e2'))
  })

  test('ポッドキャストは重複した話だけを除く', () => {
    const queued = queuedKeys([podcast(1, ['a'])])
    expect(withoutQueued(podcast(1, ['a', 'b']), queued)).toEqual(podcast(1, ['b']))
    expect(withoutQueued(podcast(1, ['a']), queued)).toBeNull()
    expect(withoutQueued(podcast(2, ['a']), queued)).toEqual(podcast(2, ['a']))
  })
})
