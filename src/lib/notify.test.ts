import { describe, expect, it, vi, afterEach } from 'vitest'
import { formatRecordingSummary, notify } from './notify'

describe('formatRecordingSummary', () => {
  it('録音結果を人間可読の1行に整形する', () => {
    expect(formatRecordingSummary({ recorded: 2, failed: 1, skipped: 3, pending: 4 })).toBe(
      '録音 2件 / 失敗 1件 / スキップ 3件 / 保留 4件',
    )
  })
})

describe('notify', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('topic が空なら送信せず false を返す（fetch を呼ばない）', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const result = await notify('hello', { topic: '' })
    expect(result).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('topic があれば ntfy に POST し、成功で true を返す', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }))
    const result = await notify('done', { topic: 'my-topic', title: 't' })
    expect(result).toBe(true)
    expect(fetchSpy).toHaveBeenCalledOnce()
    const [url, init] = fetchSpy.mock.calls[0]
    expect(String(url)).toContain('/my-topic')
    expect(init?.method).toBe('POST')
  })

  it('通信失敗でも例外を投げず false を返す（バッチを止めない）', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'))
    await expect(notify('x', { topic: 'my-topic' })).resolves.toBe(false)
  })
})
