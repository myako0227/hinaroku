import { execFileSync } from 'node:child_process'

// 保存する秘密の文字列を、Windows の DPAPI（ログイン中のユーザーだけが復号できる）で暗号化する。
// 鍵を自分で管理せずに済み、ファイルを別の PC や別のユーザーへ持ち出しても読めない。

export interface SecretBox {
  protect(plain: string): string
  /** 復号できなければ例外。 */
  unprotect(sealed: string): string
}

export const SEALED_PREFIX = 'dpapi:'

// 値はコマンドライン（他のプロセスから見える）に載せず、base64 にして標準入力で渡す。
function dpapi(operation: 'Protect' | 'Unprotect', base64: string): string {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
    `$out = [Security.Cryptography.ProtectedData]::${operation}($bytes, $null, 'CurrentUser')`,
    '[Console]::Out.Write([Convert]::ToBase64String($out))',
  ].join('; ')
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: base64,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}

// 画面を開くたびに PowerShell を起動しないよう、復号結果はプロセス内に覚えておく。
const opened = new Map<string, string>()

export const dpapiBox: SecretBox = {
  protect(plain) {
    const sealed = SEALED_PREFIX + dpapi('Protect', Buffer.from(plain, 'utf8').toString('base64'))
    opened.set(sealed, plain)
    return sealed
  },
  unprotect(sealed) {
    const cached = opened.get(sealed)
    if (cached !== undefined) return cached
    const base64 = dpapi('Unprotect', sealed.slice(SEALED_PREFIX.length))
    const plain = Buffer.from(base64, 'base64').toString('utf8')
    opened.set(sealed, plain)
    return plain
  },
}
