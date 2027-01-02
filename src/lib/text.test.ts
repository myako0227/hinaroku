import { describe, expect, it } from 'vitest'
import { decodeCharRefs, htmlToText, normalizeForMatch } from './text'

describe('normalizeForMatch', () => {
  it('NFKC で全角→半角、英字は小文字化する', () => {
    expect(normalizeForMatch('ＲＡＤＩＯ ＳＨＯＷ')).toBe('radio show')
  })

  it('連続する空白・タブを単一スペースにし前後を trim する', () => {
    expect(normalizeForMatch('  a\t b  ')).toBe('a b')
  })

  it('長音記号・各種ダッシュを ASCII ハイフンに統一する', () => {
    // em ダッシュ / ASCII ハイフンが同一視される
    expect(normalizeForMatch('J—WAVE')).toBe('j-wave')
    expect(normalizeForMatch('J-WAVE')).toBe('j-wave')
    // 長音(ー) と ハイフン(U+2010) が同一視される
    expect(normalizeForMatch('コーヒー')).toBe(normalizeForMatch('コ‐ヒ‐'))
  })

  it('チルダ（範囲・波）はダッシュに統一しない', () => {
    expect(normalizeForMatch('5〜6')).not.toContain('-')
  })

  it('ゼロ幅スペース・BOM を除去する', () => {
    const zwsp = String.fromCharCode(0x200b)
    const bom = String.fromCharCode(0xfeff)
    expect(normalizeForMatch(`大島${zwsp}由香里${bom}`)).toBe('大島由香里')
  })
})

describe('htmlToText', () => {
  it('タグを除去し、実体参照(&amp; 等)を復元する', () => {
    expect(htmlToText('<p>大島&amp;清水</p>')).toBe('大島&清水')
    expect(htmlToText('a <a href="x">link</a> b')).toBe('a link b')
  })
  it('<br> は改行にする', () => {
    expect(htmlToText('l1<br>l2')).toBe('l1\nl2')
  })
})

describe('decodeCharRefs', () => {
  it('10 進と 16 進の数値文字参照を元の文字に戻し、範囲外はそのままにする', () => {
    expect(decodeCharRefs('&#43;Smile &#x2B; &#X1F600; &#99999999;')).toBe('+Smile + 😀 &#99999999;')
  })

  it('名前の文字参照を戻し、知らない名前と二重の符号化は 1 段だけにする', () => {
    expect(decodeCharRefs('&ldquo;2&times;2&rdquo;&hellip; &unknown; &constructor; &amp;lt;')).toBe('“2×2”… &unknown; &constructor; &lt;')
  })

  it('htmlToText でも数値文字参照を戻す', () => {
    expect(htmlToText('MUSIC&#43;1 it&#39;s')).toBe("MUSIC+1 it's")
  })
})
