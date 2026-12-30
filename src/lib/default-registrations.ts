// 初めて起動したときに登録しておくキーワード予約とポッドキャスト（一覧の上から順）。

import {
  addKeyword,
  addPodcast,
  getSetting,
  listKeywords,
  listPodcasts,
  setKeywordStations,
  setSetting,
  updateKeyword,
  type DB,
} from './db'

const SEEDED_KEY = 'defaults_seeded'

/** 利用者が内容を確かめてから使うように、停止中で登録する。放送局は、エリアフリーで聴く全国の局を含む。聴けない局は、予約のときに除かれる。 */
export const DEFAULT_KEYWORDS: readonly { keyword: string; preferKeyStation: boolean; stations: readonly string[] }[] =
  [
    {
      keyword:
        '日向坂, 井口眞緒, 潮紗理菜, 齊藤京子, 影山優佳, 加藤史帆, 佐々木久美, 佐々木美玲, 高瀬愛奈, 高本彩花, 東村芽依, 河田陽菜, 富田鈴花, 丹生明里, 濱岸ひより, 松田好花, 宮田愛萌, 渡邉美穂, 山口陽世, 森本茉莉',
      preferKeyStation: true,
      stations: [
        'STV',
        'TBS',
        'QRR',
        'LFR',
        'INT',
        'FMT',
        'FMJ',
        'JORF',
        'BAYFM78',
        'NACK5',
        'YFM',
        'JOAK',
        'FM-SANIN',
        'RN1',
        'RN2',
        'JOAK-FM',
        'OC2',
      ],
    },
    {
      keyword: 'オードリーのオールナイトニッポン',
      preferKeyStation: true,
      stations: ['LFR'],
    },
  ]

export const DEFAULT_PODCASTS: readonly { url: string; name: string }[] = [
  { url: 'https://podcast.1242.com/looop', name: 'Looopでんき presents 佐藤満春・富田鈴花の2人におまかせ' },
  { url: 'https://www.tfm.co.jp/podcast/hitoiki', name: 'ローソン presents 日向坂46のほっとひといき！' },
  { url: 'https://podcast.1242.com/konoka', name: '松田好花のオールナイトニッポン0(ZERO)' },
  { url: 'https://jfn-pods.com/program/300008960', name: '潮紗理菜のサリマカシーラジオ' },
  { url: 'https://jfn-pods.com/program/300011583', name: '佐々木美玲のハピハピ！ハッピーラジオ！' },
  { url: 'https://podcast.1242.com/kageyama', name: 'ＳＭＡＳ プレゼンツ 影山優佳のミライへ進んでマス！' },
  { url: 'https://jfn-pods.com/program/300010321', name: '日向坂46金村美玖のMikuCulture！' },
  { url: 'https://www.tfm.co.jp/podcast/yokei', name: 'ベルク presents 日向坂46の余計な事までやりましょう' },
  {
    url: 'https://jfn-pods.com/program/100000499',
    name: '日向坂46潮紗理菜のサリマカシーラジオ アフタートーク「サリマカシーのこぼれバナシー」',
  },
]

/**
 * まだ何も登録していなければ、初期の登録を入れる。入れたら true。
 * 一度調べたら記録して、利用者が削除した登録は戻さない。
 */
export function seedDefaultRegistrations(db: DB): boolean {
  return db.transaction(() => {
    if (getSetting(db, SEEDED_KEY) === '1') return false
    setSetting(db, SEEDED_KEY, '1')
    if (listKeywords(db).length > 0 || listPodcasts(db).length > 0) return false
    for (const { keyword, preferKeyStation, stations } of DEFAULT_KEYWORDS) {
      const { id } = addKeyword(db, keyword, { preferKeyStation })
      setKeywordStations(db, id, stations)
      updateKeyword(db, id, { enabled: false })
    }
    for (const { url, name } of DEFAULT_PODCASTS) addPodcast(db, url, name)
    return true
  })()
}
