import { useApp } from '../store/appStore'
import trTwRaw from './locales/tr-tw.json'
import trJaRaw from './locales/tr-ja.json'

const trTw = trTwRaw as Record<string, string>
const trJa = trJaRaw as Record<string, string>

/**
 * 轻量双语文案（中文 / 英文）辅助：
 * - zh-CN：中文
 * - zh-TW：优先查 tr-tw 词典，未收录时原样返回中文
 * - en-US：英文
 * - ja-JP：优先查 tr-ja 词典，未收录时回退英文
 */
export const tr = (cn: string, en: string): string => {
  const locale = useApp.getState().settings.locale
  if (locale === 'en-US') return en
  if (locale === 'zh-TW') return trTw[cn] ?? cn
  if (locale === 'ja-JP') return trJa[cn] ?? en
  return cn
}
