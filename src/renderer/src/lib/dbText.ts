import { useApp } from '../store/appStore'
export const tr = (cn: string, en: string) => (useApp.getState().settings.locale === 'en-US' ? en : cn)
