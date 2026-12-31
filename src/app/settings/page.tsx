import { CredentialFields } from '@/app/_components/CredentialFields'
import { OutputDirInput } from '@/app/_components/OutputDirInput'
import { PendingButton } from '@/app/_components/PendingButton'
import Link from 'next/link'
import { effectiveRadikoPlan, RADIKO_PLANS } from '@/lib/radiko-plan'
import { loadConfig, loadSecrets } from '@/lib/config'
import { getOutputDir, getSavedRadikoPlan } from '@/lib/db'
import { getDb } from '@/lib/server-db'
import { clearRadikoCredentialsAction, saveRadikoCredentialsAction, saveSettingsAction } from './actions'
import { RestoreForm } from './RestoreForm'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ radiko?: string; saved?: string; import?: string }>
}) {
  const { radiko: radikoResult, saved, import: imported } = await searchParams
  const db = getDb()
  let configOutputDir = ''
  try {
    configOutputDir = loadConfig().output_dir
  } catch {
    configOutputDir = ''
  }
  const outputDir = getOutputDir(db, configOutputDir)

  let radikoMail = ''
  let radikoHasPassword = false
  let radikoError = ''
  try {
    const secrets = loadSecrets()
    radikoMail = secrets.radiko.mail
    radikoHasPassword = secrets.radiko.password !== ''
  } catch (error) {
    radikoError = error instanceof Error ? error.message : String(error)
  }

  return (
    <main className="w-full max-w-3xl px-5 py-10">
      {/* 「保存」は 1 つにして、ページ全体を 1 つのフォームにする。他のボタンは formAction で分ける。 */}
      <form action={saveSettingsAction}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">設定</h1>
          <div className="flex flex-wrap items-center gap-2">
            <PendingButton label="保存" pendingLabel="保存中…" className="btn btn-primary" />
            <Link href="/start" className="btn btn-primary">
              初期設定
            </Link>
          </div>
        </div>

        {/* ログインできなかったときは、下の欄の知らせだけを出す。 */}
        {saved && radikoResult !== 'ng' && radikoResult !== 'error' ? (
          <p role="status" className="mt-4 text-sm text-emerald-700">
            設定を保存しました。
          </p>
        ) : null}

        <section className="mt-6">
          <OutputDirInput
            label={<h2 className="text-lg font-medium">保存先フォルダ</h2>}
            defaultValue={outputDir}
            placeholder="例: C:/radio/recordings"
            className="input mt-4 w-full"
          />
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-medium">radiko 有料会員</h2>
          <div className="card mt-4 p-4">
            {radikoError ? (
              <p className="text-sm text-alert">secrets.yaml を読めません: {radikoError}</p>
            ) : radikoResult === 'ok' && radikoMail ? (
              <p className="text-sm text-emerald-700">
                会員確認が完了しました。正しい契約プランを選択して、保存を押してください。
              </p>
            ) : radikoMail ? (
              <p className="text-sm text-emerald-700">会員確認済み</p>
            ) : null}
            {radikoResult === 'ng' ? (
              <p className="mt-2 text-sm text-alert">
                会員確認ができません。メールアドレスとパスワードを確認してください。
              </p>
            ) : null}
            {radikoResult === 'error' ? (
              <p className="mt-2 text-sm text-alert">radiko に接続できず確認できませんでした。保存していません。</p>
            ) : null}
            <div className="mt-3 space-y-3">
              {/* 保存済みのパスワードは画面に渡さない。入力欄は空のまま（保存すると残る）、●で入力済みを示す。 */}
              <CredentialFields
                savedMail={radikoMail}
                failed={radikoResult === 'ng' || radikoResult === 'error'}
                passwordPlaceholder={radikoHasPassword ? '●●●●●●●●' : undefined}
                labelClassName="block text-sm"
                textClassName="text-muted"
                inputClassName="input mt-1 w-full placeholder:text-ink"
              />
              <div className="flex flex-wrap items-center gap-2">
                {/* 結果はこの欄の上の文で知らせる。 */}
                <PendingButton
                  label="会員確認をする"
                  pendingLabel="確認中…"
                  className="btn btn-primary"
                  formAction={saveRadikoCredentialsAction}
                />
                {radikoMail ? (
                  <button type="submit" formAction={clearRadikoCredentialsAction} className="btn btn-danger">
                    認証情報を削除
                  </button>
                ) : null}
              </div>
            </div>
            <div className="mt-4 border-t border-line pt-4">
              <label className="block text-sm">
                <span className="text-muted">契約プラン</span>
                <select
                  name="plan"
                  defaultValue={effectiveRadikoPlan(getSavedRadikoPlan(db), radikoMail !== '' && radikoHasPassword)}
                  key={effectiveRadikoPlan(getSavedRadikoPlan(db), radikoMail !== '' && radikoHasPassword)}
                  disabled={!radikoMail || !radikoHasPassword}
                  className="input mt-1 block min-h-11"
                >
                  {RADIKO_PLANS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </section>
      </form>

      {/* 上の「保存」とは別に、その場で保存・復元をする。 */}
      <section id="transfer" className="mt-10 scroll-mt-4">
        <h2 className="text-lg font-medium">キーワード予約とポッドキャストの設定内容の保存・復元</h2>
        <div className="card mt-4 p-4">
          {imported === 'ok' ? (
            <p role="status" className="mb-3 text-sm text-emerald-700">
              設定内容を復元しました。
            </p>
          ) : null}
          {imported === 'error' ? (
            <p className="mb-3 text-sm text-alert">復元できませんでした。ファイルを確認してください。</p>
          ) : null}
          <a href="/api/registrations" download className="btn btn-primary">
            ファイルに設定内容を保存
          </a>
          <RestoreForm />
        </div>
      </section>
    </main>
  )
}
