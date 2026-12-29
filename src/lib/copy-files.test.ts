import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { copyableFiles, destinationPath } from './copy-files'

describe('copyableFiles', () => {
  it('実際にあるファイルだけを、重複なく返す', () => {
    const exists = (path: string): boolean => !path.endsWith('gone.m4a')

    expect(copyableFiles(['a.m4a', '', 'gone.m4a', 'a.m4a', 'b.mp3'], exists)).toEqual([
      resolve('a.m4a'),
      resolve('b.mp3'),
    ])
  })
})

describe('destinationPath', () => {
  it('同じ名前があれば番号を付けて、上書きしない', () => {
    const taken = new Set([join('out', 'a.m4a'), join('out', 'a (1).m4a')])
    const exists = (path: string): boolean => taken.has(path)

    expect(destinationPath('out', join('src', 'a.m4a'), exists)).toBe(join('out', 'a (2).m4a'))
    expect(destinationPath('out', join('src', 'b.m4a'), exists)).toBe(join('out', 'b.m4a'))
  })
})
