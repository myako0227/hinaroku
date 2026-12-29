import { resolveFfmpegPath } from './ffmpeg-path'
import { logger } from './logger'
import { dpapiBox, SEALED_PREFIX, type SecretBox } from './secret-box'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse as parseYaml, stringify } from 'yaml'
import { z } from 'zod'

const configSchema = z.object({
  output_dir: z.string().min(1),
  radiko: z
    .object({
      area_free: z.boolean().default(false),
      stations: z.array(z.string()).default([]),
    })
    .default({ area_free: false, stations: [] }),
  nhk: z
    .object({
      areas: z.array(z.string()).default([]),
      // 監視するサービス（r1=第1 / r2=第2 / r3=NHK-FM）。既定はラジオ第1のみ。
      services: z.array(z.string()).default(['r1']),
    })
    .default({ areas: [], services: ['r1'] }),
  // 外部バイナリのパス。radiko 録音は Node 実装（lib/radiko.ts）なので、ffmpeg 以外のパスは持たない。
  tools: z
    .object({
      // 全録音/DL 経路が使う ffmpeg のパス（PATH 通っていれば 'ffmpeg'）。
      ffmpeg_path: z.string().default('ffmpeg'),
    })
    .default({ ffmpeg_path: 'ffmpeg' }),
  notify: z.object({ ntfy_topic: z.string().default('') }).default({ ntfy_topic: '' }),
})

export type Config = z.infer<typeof configSchema>

const secretsSchema = z.object({
  radiko: z
    .object({
      mail: z.string().default(''),
      password: z.string().default(''),
    })
    .default({ mail: '', password: '' }),
})

export type Secrets = z.infer<typeof secretsSchema>

function formatIssues(error: z.ZodError): string {
  return error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
}

/**
 * config.yaml は任意。無ければ既定値で動く（設定の多くは画面から DB に保存するため）。
 * 録音の保存先の既定は ./recordings（gitignore 済み）。画面の「保存先フォルダ」が設定されていればそちらが優先される。
 */
export function loadConfig(path: string = resolve(process.cwd(), 'config.yaml')): Config {
  const raw: unknown = existsSync(path) ? parseYaml(readFileSync(path, 'utf8')) : {}
  const given = typeof raw === 'object' && raw !== null ? raw : {}
  const result = configSchema.safeParse({ output_dir: resolve(process.cwd(), 'recordings'), ...given })
  if (!result.success) {
    throw new Error(`config.yaml の内容が不正です:\n${formatIssues(result.error)}`)
  }
  return { ...result.data, tools: { ffmpeg_path: resolveFfmpegPath(result.data.tools.ffmpeg_path) } }
}

const defaultSecretsPath = (): string => resolve(process.cwd(), 'secrets.yaml')

/** secrets.yaml をそのまま読む（パスワードは暗号化されたまま）。 */
function readSecretsFile(path: string): Secrets {
  if (!existsSync(path)) return secretsSchema.parse({})
  let raw: unknown
  try {
    raw = parseYaml(readFileSync(path, 'utf8'))
  } catch {
    // 解析エラーの文には該当の行（パスワードを含み得る）が入るので、ログに出さない。
    throw new Error('secrets.yaml の書式が不正です。')
  }
  const result = secretsSchema.safeParse(raw ?? {})
  if (!result.success) {
    throw new Error(`secrets.yaml の内容が不正です:\n${formatIssues(result.error)}`)
  }
  return result.data
}

/**
 * secrets.yaml は録音時のみ必須。無ければ空の既定値を返す（EPG 取得・マッチングだけなら不要）。
 * 返すパスワードは復号済み。復号できないときは未設定として扱う。
 */
export function loadSecrets(path: string = defaultSecretsPath(), box: SecretBox = dpapiBox): Secrets {
  const { radiko } = readSecretsFile(path)
  if (!radiko.password.startsWith(SEALED_PREFIX)) return { radiko }
  try {
    return { radiko: { ...radiko, password: box.unprotect(radiko.password) } }
  } catch {
    logger.warn('radiko のパスワードを復号できません。設定画面で入力し直してください。')
    return { radiko: { ...radiko, password: '' } }
  }
}

function writeSecretsFile(path: string, secrets: Secrets): void {
  const header = '# radiko プレミアム会員のログイン情報。設定画面から保存される。gitignore 対象・コミット禁止。\n'
  writeFileSync(path, header + stringify(secrets), 'utf8')
}

/** 平文で書かれているパスワード（以前の保存や手書き）を暗号化して書き直す。 */
export function sealPlainPassword(path: string = defaultSecretsPath(), box: SecretBox = dpapiBox): void {
  try {
    const { radiko } = readSecretsFile(path)
    if (!radiko.password || radiko.password.startsWith(SEALED_PREFIX)) return
    writeSecretsFile(path, { radiko: { ...radiko, password: box.protect(radiko.password) } })
  } catch (error) {
    logger.warn('radiko のパスワードを暗号化できません', error instanceof Error ? error.message : String(error))
  }
}

/**
 * 設定画面から radiko の認証情報を保存する（secrets.yaml を書き換える）。
 * - mail が空なら認証情報を削除する（mail/password とも空）。
 * - password が空で mail がある場合は、保存済みのパスワードを残す（画面には既存値を出さない）。
 * パスワードはログに出さない。
 */
export function saveRadikoCredentials(
  input: { mail: string; password: string },
  path: string = defaultSecretsPath(),
  box: SecretBox = dpapiBox,
): void {
  const mail = input.mail.trim()
  // 既存ファイルが壊れていても、画面からは上書きで直せるようにする（パスワードは引き継げないだけ）。
  let current: Secrets = secretsSchema.parse({})
  try {
    current = loadSecrets(path, box)
  } catch {
    current = secretsSchema.parse({})
  }
  const secret = input.password !== '' ? input.password : current.radiko.password
  writeSecretsFile(path, {
    radiko: mail === '' ? { mail: '', password: '' } : { mail, password: secret ? box.protect(secret) : '' },
  })
}
