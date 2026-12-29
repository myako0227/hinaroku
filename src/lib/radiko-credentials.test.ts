import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadSecrets, saveRadikoCredentials } from './config'

// 実際の secrets.yaml は触らず、一時フォルダの中で確認する。
let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hinaroku-secrets-'))
  path = join(dir, 'secrets.yaml')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('saveRadikoCredentials', () => {
  it('新規に保存して読み直せる', () => {
    saveRadikoCredentials({ mail: ' user@example.com ', password: 'pw: with #special' }, path)
    const s = loadSecrets(path)
    expect(s.radiko.mail).toBe('user@example.com')
    expect(s.radiko.password).toBe('pw: with #special')
  })

  it('パスワード欄が空なら保存済みのパスワードを残す', () => {
    saveRadikoCredentials({ mail: 'a@example.com', password: 'secret1' }, path)
    saveRadikoCredentials({ mail: 'b@example.com', password: '' }, path)
    const s = loadSecrets(path)
    expect(s.radiko.mail).toBe('b@example.com')
    expect(s.radiko.password).toBe('secret1')
  })

  it('パスワードを入力すれば置き換える', () => {
    saveRadikoCredentials({ mail: 'a@example.com', password: 'old' }, path)
    saveRadikoCredentials({ mail: 'a@example.com', password: 'new' }, path)
    expect(loadSecrets(path).radiko.password).toBe('new')
  })

  it('メールを空にすると認証情報を削除する', () => {
    saveRadikoCredentials({ mail: 'a@example.com', password: 'secret1' }, path)
    saveRadikoCredentials({ mail: '', password: '' }, path)
    const s = loadSecrets(path)
    expect(s.radiko.mail).toBe('')
    expect(s.radiko.password).toBe('')
  })

  it('壊れた既存ファイルは上書きで直せる', () => {
    writeFileSync(path, 'radiko: [this is: not valid', 'utf8')
    saveRadikoCredentials({ mail: 'a@example.com', password: 'pw' }, path)
    expect(loadSecrets(path).radiko.mail).toBe('a@example.com')
  })

  it('保存先に秘密情報のコメント見出しを付ける', () => {
    saveRadikoCredentials({ mail: 'a@example.com', password: 'pw' }, path)
    expect(readFileSync(path, 'utf8').startsWith('# radiko')).toBe(true)
  })
})

describe('secrets.yaml の書式が不正なとき', () => {
  it('エラーの文にファイルの中身を含めない', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'hinaroku-')), 'secrets.yaml')
    writeFileSync(path, 'radiko:\n  password: "DUMMY-PASSWORD\n', 'utf8')

    expect(() => loadSecrets(path)).toThrow(/^secrets\.yaml の書式が不正です。$/)
  })
})
