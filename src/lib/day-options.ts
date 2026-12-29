/** 曜日の表示（月〜日）と JS getDay 値（0=日〜6=土）の対応。 */
export const DAY_OPTIONS = [
  { v: 1, label: '月' },
  { v: 2, label: '火' },
  { v: 3, label: '水' },
  { v: 4, label: '木' },
  { v: 5, label: '金' },
  { v: 6, label: '土' },
  { v: 0, label: '日' },
] as const
