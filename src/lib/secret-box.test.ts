import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadSecrets, saveRadikoCredentials, sealPlainPassword } from './config'
import { dpapiBox, type SecretBox } from './secret-box'

const fake: SecretBox = {
  protect: (plain) => `dpapi:${Buffer.from(plain).toString('hex')}`,
  unprotect: (sealed) => Buffer.from(sealed.slice('dpapi:'.length), 'hex').toString(),
}

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hinaroku-secret-'))
  path = join(dir, 'secrets.yaml')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('radiko のパスワードは暗号化して保存する', () => {
  it('ファイルには平文を残さず、読み込むと元に戻る', () => {
    saveRadikoCredentials({ mail: 'a@example.com', password: 'test-password' }, path, fake)
    expect(readFileSync(path, 'utf8')).not.toContain('test-password')
    expect(loadSecrets(path, fake).radiko.password).toBe('test-password')
  })

  it('以前の平文のパスワードは読めて、暗号化し直せる', () => {
    writeFileSync(path, "radiko:\n  mail: 'a@example.com'\n  password: 'test-password'\n", 'utf8')
    expect(loadSecrets(path, fake).radiko.password).toBe('test-password')
    sealPlainPassword(path, fake)
    expect(readFileSync(path, 'utf8')).not.toContain('test-password')
    expect(loadSecrets(path, fake).radiko.password).toBe('test-password')
  })

  it('復号できないとき（別の PC から持ってきた等）は、パスワード未設定として扱う', () => {
    saveRadikoCredentials({ mail: 'a@example.com', password: 'test-password' }, path, fake)
    const broken: SecretBox = {
      ...fake,
      unprotect: () => {
        throw new Error('復号できない')
      },
    }
    expect(loadSecrets(path, broken).radiko).toEqual({ mail: 'a@example.com', password: '' })
  })

  it.skipIf(process.platform !== 'win32')(
    'DPAPI で暗号化して復号できる',
    () => {
      const sealed = dpapiBox.protect('テスト test-password')
      expect(sealed).toMatch(/^dpapi:/)
      expect(sealed).not.toContain('test-password')
      // キャッシュを通さず、実際に復号させる
      const copy = `${sealed.slice(0, 6)}${sealed.slice(6)} `
      expect(dpapiBox.unprotect(copy)).toBe('テスト test-password')
    },
    30_000,
  )
})
