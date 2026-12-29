'use client'

import { useEffect, useState } from 'react'

/**
 * 入力中の値。確認の送信後は画面が作り直されるので、ブラウザのメモリにだけ覚える（どこにも保存しない）。
 */
let draft: { mail: string; password: string } | null = null

/** radiko 有料会員のメールアドレスとパスワードの欄。確認に失敗しても入力は消さない。 */
export function CredentialFields({
  savedMail,
  failed,
  passwordPlaceholder,
  required = false,
  labelClassName,
  textClassName,
  inputClassName,
}: {
  savedMail: string
  /** 直前の確認が失敗した。 */
  failed: boolean
  passwordPlaceholder?: string
  required?: boolean
  labelClassName: string
  textClassName: string
  inputClassName: string
}) {
  const [values, setValues] = useState(() => (failed && draft ? draft : { mail: savedMail, password: '' }))

  useEffect(() => {
    if (!failed) draft = null
  }, [failed])

  function change(next: { mail: string; password: string }): void {
    draft = next
    setValues(next)
  }

  return (
    <>
      <label className={labelClassName}>
        <span className={textClassName}>メールアドレス</span>
        <input
          name="mail"
          type="email"
          required={required}
          value={values.mail}
          onChange={(e) => change({ ...values, mail: e.target.value })}
          autoComplete="off"
          className={inputClassName}
        />
      </label>
      <label className={labelClassName}>
        <span className={textClassName}>パスワード</span>
        <input
          name="password"
          type="password"
          value={values.password}
          onChange={(e) => change({ ...values, password: e.target.value })}
          autoComplete="new-password"
          placeholder={passwordPlaceholder}
          className={inputClassName}
        />
      </label>
    </>
  )
}
