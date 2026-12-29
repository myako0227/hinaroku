import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { revealArgument } from './reveal'

const file = resolve('recordings', '番組 名', 'a b.m4a')

describe('revealArgument', () => {
  it('ファイルがあれば選択して開く', () => {
    expect(revealArgument(file, () => true)).toBe(`/select,"${file}"`)
  })

  it('ファイルが無ければフォルダを開き、フォルダも無ければ何もしない', () => {
    expect(revealArgument(file, (p) => p !== file)).toBe(`"${resolve('recordings', '番組 名')}"`)
    expect(revealArgument(file, () => false)).toBeNull()
    expect(revealArgument('', () => true)).toBeNull()
  })
})
