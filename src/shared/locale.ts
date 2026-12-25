import type { Locale } from './types'

/** 按当前界面语言从四套文案中选择（用于主进程对话框 / 系统通知等少量硬编码文案） */
export function localeText<T>(locale: string | null | undefined, zhCN: T, zhTW: T, en: T, ja: T): T {
  switch (locale) {
    case 'zh-TW':
      return zhTW
    case 'en-US':
      return en
    case 'ja-JP':
      return ja
    default:
      return zhCN
  }
}

/** 提供给 AI 的回复语言名称 */
export function replyLanguageName(locale: Locale | string | null | undefined): string {
  switch (locale) {
    case 'zh-TW':
      return 'Traditional Chinese'
    case 'en-US':
      return 'English'
    case 'ja-JP':
      return 'Japanese'
    default:
      return 'Simplified Chinese'
  }
}
