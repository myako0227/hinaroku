import { describe, expect, it } from 'vitest'
import { addPodcast, deleteKeyword, listKeywords, listPodcasts, openDb } from './db'
import { DEFAULT_KEYWORDS, DEFAULT_PODCASTS, seedDefaultRegistrations } from './default-registrations'

describe('seedDefaultRegistrations', () => {
  it('初めてのときだけ入れて、削除した登録は戻さない', () => {
    const db = openDb(':memory:')

    expect(seedDefaultRegistrations(db)).toBe(true)
    expect(listKeywords(db).map((k) => k.keyword)).toEqual(DEFAULT_KEYWORDS.map((k) => k.keyword))
    expect(listKeywords(db).map((k) => k.stations)).toEqual(DEFAULT_KEYWORDS.map((k) => k.stations))
    expect(listKeywords(db).every((k) => !k.enabled)).toBe(true)
    expect(listPodcasts(db).map((p) => p.url)).toEqual(DEFAULT_PODCASTS.map((p) => p.url))

    for (const keyword of listKeywords(db)) deleteKeyword(db, keyword.id)
    expect(seedDefaultRegistrations(db)).toBe(false)
    expect(listKeywords(db)).toEqual([])
    db.close()
  })

  it('すでに登録があれば、何も足さない', () => {
    const db = openDb(':memory:')
    addPodcast(db, 'https://example.com/feed.xml')

    expect(seedDefaultRegistrations(db)).toBe(false)
    expect(listKeywords(db)).toEqual([])
    db.close()
  })
})
