import { useApp } from '../store/appStore'
import { Spinner } from '../components/ui'

import { lazy, Suspense } from 'react'
const GeneralSection = lazy(() => import('./settings/GeneralSection').then((m) => ({ default: m.GeneralSection })))
const AiSection = lazy(() => import('./settings/AiSection').then((m) => ({ default: m.AiSection })))
const SqlSection = lazy(() => import('./settings/SqlSection').then((m) => ({ default: m.SqlSection })))
const ShortcutsSection = lazy(() => import('./settings/ShortcutsSection').then((m) => ({ default: m.ShortcutsSection })))
const BackupSection = lazy(() => import('./settings/BackupSection').then((m) => ({ default: m.BackupSection })))
const AboutSection = lazy(() => import('./settings/AboutSection').then((m) => ({ default: m.AboutSection })))
const TerminalSettings = lazy(() => import('../terminal/Settings').then((m) => ({ default: m.TerminalSettings })))

export function Settings(): React.JSX.Element {
  // 设置是整页模块（不占标签页）；分区导航由左侧 Sidebar（SettingsSidebar）承担，页面内不再重复渲染第二套菜单
  const section = useApp((s) => s.settingsPath) || 'general'
  return (
    <div className="flex h-full min-h-0 bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="settings-content mx-auto max-w-[880px] px-6 py-5">
          <Suspense fallback={<Spinner />}>
            {section === 'general' && <GeneralSection />}
            {section === 'ai' && <AiSection />}
            {section === 'sql' && <SqlSection />}
            {section === 'terminal' && <TerminalSettings />}
            {section === 'shortcuts' && <ShortcutsSection />}
            {section === 'backup' && <BackupSection />}
            {section === 'about' && <AboutSection />}
          </Suspense>
        </div>
      </div>
    </div>
  )
}
