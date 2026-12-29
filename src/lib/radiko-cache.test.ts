import { describe, expect, it, vi } from 'vitest'
import { cached } from './radiko-cache'

describe('cached', () => {
  it('期限内は取得せず、期限が切れたら取り直す', async () => {
    const load = vi.fn().mockResolvedValue(['a'])
    await cached('k', 100, load, 0)
    await cached('k', 100, load, 99)
    await cached('k', 100, load, 100)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('失敗と空の結果は覚えない', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('失敗')).mockResolvedValueOnce([]).mockResolvedValue(['a'])
    await expect(cached('f', 100, load, 0)).rejects.toThrow()
    await cached('f', 100, load, 1)
    expect(await cached('f', 100, load, 2)).toEqual(['a'])
  })
})
