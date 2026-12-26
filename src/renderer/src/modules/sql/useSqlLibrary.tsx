import { uiText } from '../../lib/i18n'
import { tr } from '../../lib/sqlInsight'
import { useCallback, useEffect, useState } from 'react'
import { Clock, Star, Trash2, Wrench, X } from 'lucide-react'
import type { QueryFavorite } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg, fmtDuration, fmtTime } from '../../lib/utils'
import { Badge, Button, IconButton, Modal, Select, Textarea } from '../../components/ui'
import type { SqlTabSession } from './session'

export function useSqlLibrary(session: SqlTabSession, connectionId: string, effectiveSql: () => string, onInsert: () => void) {
  const { state, patch } = session
  const toast = useApp((s) => s.toast)
  const [historyStatus, setHistoryStatus] = useState('')
  const [history, setHistory] = useState<
    {
      id: string
      sql: string
      status: string
      durationMs: number | null
      rowsAffected: number | null
      error: string | null
      aiGenerated: boolean
      createdAt: number
    }[]
  >([])
  const [historyKw, setHistoryKw] = useState('')
  const [favorites, setFavorites] = useState<QueryFavorite[]>([])
  const [favModal, setFavModal] = useState<{ id?: string; name: string; content: string } | null>(null)
  const loadHistory = useCallback(async () => {
    try {
      const list = await api.db.sqlHistory(connectionId || undefined, 200)
      setHistory(list)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }, [connectionId, toast])

  useEffect(() => {
    if (state.showHistory) void loadHistory()
  }, [state.showHistory, loadHistory])

  const loadFavorites = useCallback(async () => {
    try {
      const list = await api.favorites.list('sql', connectionId || null)
      setFavorites(list)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }, [connectionId, toast])

  useEffect(() => {
    if (state.showFavorites) void loadFavorites()
  }, [state.showFavorites, loadFavorites])

  const panels = (
    <>
      {/* 收藏面板 */}
      {state.showFavorites && (
        <div className="flex w-[320px] shrink-0 flex-col border-l border-border bg-panel">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <span className="flex items-center gap-1.5 text-[12px] font-semibold">
              <Star size={13} /> {uiText('SqlEditor.SqlSnippets')}
            </span>
            <div className="flex items-center gap-1">
              <button
                className="text-[11px] text-primary hover:underline"
                disabled={!state.sql.trim()}
                onClick={() => setFavModal({ name: '', content: effectiveSql() })}
              >
                {uiText('SqlEditor.Favorite')}
              </button>
              <IconButton size="sm" title={uiText('Common.Close')} onClick={() => patch({ showFavorites: false })}>
                <X size={14} />
              </IconButton>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {favorites.length === 0 && (
              <div className="p-3 text-center text-[12px] text-muted-foreground">{uiText('SqlEditor.SaveFrequentlyUsedSqlAndLoad')}</div>
            )}
            {favorites.map((f) => (
              <div key={f.id} className="mb-1.5 rounded-lg border border-border bg-card p-2 hover:border-primary/40">
                <div className="flex items-center gap-1.5">
                  <button
                    className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:text-primary"
                    title={uiText('SqlEditor.LoadInEditor')}
                    onClick={() => {
                      patch({ sql: f.content, aiGenerated: false })
                      onInsert()
                    }}
                  >
                    {f.name}
                  </button>
                  <IconButton
                    size="sm"
                    title={uiText('SqlEditor.RenameFavorite')}
                    onClick={() => setFavModal({ id: f.id, name: f.name, content: f.content })}
                  >
                    <Wrench size={12} />
                  </IconButton>
                  <IconButton
                    size="sm"
                    title={uiText('Common.RemoveFavorite')}
                    onClick={async () => {
                      await api.favorites.remove(f.id).catch(() => undefined)
                      void loadFavorites()
                    }}
                  >
                    <Trash2 size={12} className="text-destructive" />
                  </IconButton>
                </div>
                <div className="selectable mt-1 line-clamp-3 font-mono text-[11px] leading-snug text-muted-foreground">{f.content}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 历史面板 */}
      {state.showHistory && (
        <div className="flex w-[320px] shrink-0 flex-col border-l border-border bg-panel">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <span className="flex items-center gap-1.5 text-[12px] font-semibold">
              <Clock size={13} /> {uiText('SqlEditor.SqlHistory2')}
            </span>
            <div className="flex items-center gap-1">
              <button
                className="text-[11px] text-muted-foreground hover:text-destructive"
                onClick={async () => {
                  await api.db.clearSqlHistory(connectionId || undefined).catch(() => undefined)
                  void loadHistory()
                }}
              >
                {uiText('Common.Clear')}
              </button>
              <IconButton size="sm" title={uiText('Common.Close')} onClick={() => patch({ showHistory: false })}>
                <X size={14} />
              </IconButton>
            </div>
          </div>
          <div className="p-2">
            <Select value={historyStatus} onChange={(e) => setHistoryStatus(e.target.value)}>
              <option value="">{tr('全部记录', 'All')}</option>
              <option value="error">{tr('失败', 'Failed')}</option>
              <option value="success">{tr('成功', 'Success')}</option>
              <option value="slow">≥ 1 s</option>
              <option value="ai">AI</option>
            </Select>
            <input
              className="field-sm w-full"
              placeholder={uiText('SqlEditor.FilterSql')}
              value={historyKw}
              onChange={(e) => setHistoryKw(e.target.value)}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {history
              .filter(
                (h) =>
                  !historyStatus ||
                  (historyStatus === 'slow'
                    ? (h.durationMs ?? 0) >= 1000
                    : historyStatus === 'ai'
                      ? h.aiGenerated
                      : h.status === historyStatus)
              )
              .filter((h) => !historyKw.trim() || h.sql.toLowerCase().includes(historyKw.trim().toLowerCase()))
              .map((h) => (
                <button
                  key={h.id}
                  className="mb-1.5 block w-full rounded-lg border border-border bg-card p-2 text-left hover:border-primary/40 hover:bg-accent/60"
                  onClick={() => {
                    patch({ sql: h.sql, aiGenerated: h.aiGenerated })
                    onInsert()
                  }}
                  title={uiText('SqlEditor.LoadInEditor')}
                >
                  <div className="selectable line-clamp-3 font-mono text-[11.5px] leading-snug text-foreground/90">{h.sql}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                    <span className={h.status === 'success' ? 'text-emerald-600' : 'text-destructive'}>
                      {h.status === 'success' ? uiText('Common.Success') : uiText('Common.Failed')}
                    </span>
                    {h.durationMs !== null && <span>{fmtDuration(h.durationMs)}</span>}
                    {h.rowsAffected !== null && (
                      <span>
                        {h.rowsAffected} {uiText('Common.Rows')}
                      </span>
                    )}
                    {h.aiGenerated && (
                      <Badge color="purple" className="!py-0 !text-[9.5px]">
                        AI
                      </Badge>
                    )}
                    <span className="ml-auto">{fmtTime(h.createdAt).slice(5, 16)}</span>
                  </div>
                  {h.error && <div className="mt-1 truncate text-[11px] text-destructive">{h.error}</div>}
                </button>
              ))}
            {history.length === 0 && (
              <div className="p-3 text-center text-[12px] text-muted-foreground">{uiText('SqlEditor.NoHistory')}</div>
            )}
          </div>
        </div>
      )}
      {/* 收藏弹窗 */}
      <Modal
        open={!!favModal}
        onClose={() => setFavModal(null)}
        title={favModal?.id ? uiText('SqlEditor.EditFavorite') : uiText('SqlEditor.SaveSql')}
        width={560}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setFavModal(null)}>
              {uiText('Common.Cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                if (!favModal) return
                if (!favModal.name.trim()) return toast('warning', uiText('SqlEditor.EnterAName'))
                if (!favModal.content.trim()) return toast('warning', uiText('SqlEditor.SqlCannotBeEmpty'))
                try {
                  await api.favorites.save({
                    id: favModal.id,
                    module: 'sql',
                    connectionId: connectionId || null,
                    name: favModal.name.trim(),
                    content: favModal.content
                  })
                  toast('success', favModal.id ? uiText('SqlEditor.FavoriteUpdated') : uiText('SqlEditor.Saved'))
                  setFavModal(null)
                  void loadFavorites()
                } catch (e) {
                  toast('error', errMsg(e))
                }
              }}
            >
              {uiText('Common.Save')}
            </Button>
          </>
        }
      >
        {favModal && (
          <div className="space-y-3">
            <div>
              <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.Name')}</div>
              <input
                className="field-sm w-full"
                autoFocus
                placeholder={uiText('SqlEditor.OrdersInTheLastDays')}
                value={favModal.name}
                onChange={(e) => setFavModal({ ...favModal, name: e.target.value })}
              />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.Sql')}</div>
              <Textarea
                data-font-text="sql"
                data-font-scope="sql"
                rows={10}
                className="font-mono"
                value={favModal.content}
                onChange={(e) => setFavModal({ ...favModal, content: e.target.value })}
              />
            </div>
          </div>
        )}
      </Modal>
    </>
  )
  return { panels, loadHistory, setFavModal }
}
