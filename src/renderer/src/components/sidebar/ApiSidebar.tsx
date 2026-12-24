import {useScope} from '../../studio/state'
import { uiText } from '../../lib/i18n'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FilePlus2,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload
} from 'lucide-react'
import type { ApiCollection, ApiItem } from '@shared/types'
import { useApp } from '../../store/appStore'
import { useApiTree } from '../../store/apiTreeStore'
import { api, errMsg } from '../../lib/utils'
import { Button, Empty, Field, IconButton, Input, Menu, Modal, Spinner, Textarea, cn, useMenuState } from '../ui'
import { SidebarHeader } from './DbSidebar'

export function methodColor(method: string): string {
  switch (method) {
    case 'GET':
      return '#16a34a'
    case 'POST':
      return '#d97706'
    case 'PUT':
      return '#2563eb'
    case 'PATCH':
      return '#7c3aed'
    case 'DELETE':
      return '#dc2626'
    case 'HEAD':
      return '#0891b2'
    case 'OPTIONS':
      return '#64748b'
    default:
      return '#64748b'
  }
}

function MethodTag({ method }: { method: string }): React.JSX.Element {
  return (
    <span className="w-[38px] shrink-0 text-right font-mono text-[9.5px] font-bold leading-none" style={{ color: methodColor(method) }}>
      {method}
    </span>
  )
}

export function ApiSidebar(): React.JSX.Element {
  const activeTabId = useApp((s) => s.activeTabId)
  const tabs = useApp((s) => s.tabs)
  const openTab = useApp((s) => s.openTab)
  const closeTabs = useApp((s) => s.closeTabs)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const version = useApiTree((s) => s.version)
  const bump = useApiTree((s) => s.bump)

  const {p:scope}=useScope()
  const [collections, setCollections] = useState<ApiCollection[]>([])
  const [items, setItems] = useState<ApiItem[]>([])
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [modal, setModal] = useState<{ type: 'newCollection' | 'import' | 'renameCollection' | 'renameItem'; id?: string; value?: string } | null>(null)
  const [importText, setImportText] = useState('')
  const [importKind, setImportKind] = useState<'postman' | 'openapi'>('postman')
  const [menu, setMenu] = useState<{ kind: 'collection' | 'item'; id: string } | null>(null)
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 })
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const [cols, its] = await Promise.all([api.api.listCollections(), api.api.listItems()])
      setCollections(cols)
      setItems(its)
    } catch (e) {
      toast('error', uiText('ApiSidebar.CannotLoadCollections') + errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void refresh()
  }, [refresh, version])

  const activeTab = tabs.find((t) => t.id === activeTabId)
  const activeRequestId = activeTab?.type === 'api' ? activeTab.params.requestId : undefined

  const childrenOf = useMemo(() => {
    const map = new Map<string, ApiItem[]>()
    for (const it of items) {
      const key = it.collectionId + '::' + (it.parentId ?? '')
      const arr = map.get(key) ?? []
      arr.push(it)
      map.set(key, arr)
    }
    for (const arr of map.values()) arr.sort((a, b) => Number(a.type === 'request') - Number(b.type === 'request') || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    return map
  }, [items])

  const toggle = (id: string): void => setExpanded((e) => ({ ...e, [id]: !e[id] }))

  const openRequest = (it: ApiItem): void => {
    openTab({ type: 'api', title: it.name, params: { requestId: it.id, collectionId: it.collectionId }, dedupeKey: 'api:' + it.id })
  }

  const createRequest = async (collectionId: string, parentId: string | null): Promise<void> => {
    try {
      const it = await api.api.createItem({ collectionId, parentId, type: 'request', name: uiText('ApiSidebar.NewRequest2') })
      bump()
      setExpanded((e) => ({ ...e, [collectionId]: true, ...(parentId ? { [parentId]: true } : {}) }))
      openTab({ type: 'api', title: it.name, params: { requestId: it.id, collectionId }, dedupeKey: 'api:' + it.id })
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const createFolder = async (collectionId: string, parentId: string | null): Promise<void> => {
    try {
      const it = await api.api.createItem({ collectionId, parentId, type: 'folder', name: uiText('ApiSidebar.NewFolder2') })
      bump()
      setExpanded((e) => ({ ...e, [collectionId]: true, ...(parentId ? { [parentId]: true } : {}) }))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const exportCollection = async (col: ApiCollection, kind: 'postman' | 'openapi'): Promise<void> => {
    try {
      const text = kind === 'postman' ? await api.api.exportPostman(col.id) : await api.api.generateOpenApi(col.id)
      const path = await api.dialog.pickSavePath(`${col.name}.${kind === 'postman' ? 'postman_collection' : 'openapi'}.json`, [{ name: 'JSON', extensions: ['json'] }])
      if (!path) return
      await api.file.writeText(path, text)
      toast('success', uiText('Common.ExportedTo', path))
    } catch (e) {
      toast('error', uiText('Common.ExportFailed') + errMsg(e))
    }
  }

  const deleteItem = async (it: ApiItem): Promise<void> => {
    const ok = await confirm({
      title: it.type === 'folder' ? uiText('ApiSidebar.DeleteFolder') : uiText('Common.DeleteRequest'),
      message: uiText('ApiSidebar.Delete', it.name, it.type === 'folder' ? uiText('ApiSidebar.AndAllRequestsInsideIt') : ''),
      tone: 'danger',
      confirmLabel: uiText('Common.Delete')
    })
    if (!ok) return
    try {
      await api.api.deleteItem(it.id)
      closeTabs((t) => t.type === 'api' && !!t.params.requestId && (t.params.requestId === it.id || !items.some((x) => x.id === t.params.requestId)))
      bump()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const deleteCollection = async (col: ApiCollection): Promise<void> => {
    const ok = await confirm({ title: uiText('ApiSidebar.DeleteCollection'), message: uiText('ApiSidebar.DeleteCollectionAndAllRequestsAnd', col.name, items.filter((i) => i.collectionId === col.id).length), tone: 'danger', confirmLabel: uiText('Common.Delete') })
    if (!ok) return
    try {
      await api.api.deleteCollection(col.id)
      closeTabs((t) => t.type === 'api' && t.params.collectionId === col.id)
      bump()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const duplicateItem = async (it: ApiItem): Promise<void> => {
    try {
      await api.api.duplicateItem(it.id)
      bump()
      toast('success', uiText('Common.Copied'))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const renameItem = (it: ApiItem): void => {
    setModal({ type: 'renameItem', id: it.id, value: it.name })
  }

  const doImportFromFile = async (kind: 'postman' | 'openapi'): Promise<void> => {
    setBusy(true)
    try {
      const res = await api.net.importFromFile(kind)
      if (!res) return
      const warnings = (res.warnings as string[] | undefined) ?? []
      toast('success', uiText('ApiSidebar.Imported', String(res.name), res.requestCount ? uiText('ApiSidebar.Requests', res.requestCount) : '', warnings.length ? uiText('ApiSidebar.Warnings', warnings.length) : ''))
      if (res.collectionId) setExpanded((e) => ({ ...e, [String(res.collectionId)]: true }))
      bump()
    } catch (e) {
      toast('error', uiText('Common.ImportFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const doImportFromText = async (): Promise<void> => {
    if (!importText.trim()) return
    setBusy(true)
    try {
      if (importKind === 'postman') {
        const res = await api.api.importPostman(importText)
        toast('success', uiText('ApiSidebar.ImportedPostmanCollection', res.name, res.warnings.length ? uiText('ApiSidebar.Warnings2', res.warnings.length) : ''))
        setExpanded((e) => ({ ...e, [res.collectionId]: true }))
      } else {
        const res = await api.api.importOpenApi(importText)
        toast('success', uiText('ApiSidebar.ImportedOpenapiRequests', res.name, res.requestCount))
        setExpanded((e) => ({ ...e, [res.collectionId]: true }))
      }
      setModal(null)
      setImportText('')
      bump()
    } catch (e) {
      toast('error', uiText('Common.ImportFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const renderItem = (it: ApiItem, depth: number): React.JSX.Element => {
    if (it.type === 'folder') {
      const open = !!expanded[it.id]
      const kids = childrenOf.get(it.collectionId + '::' + it.id) ?? []
      return (
        <div key={it.id}>
          <div
            className="group flex h-[27px] cursor-pointer items-center gap-1 rounded-md pr-1 text-[12.5px] hover:bg-muted/70"
            style={{ paddingLeft: 8 + depth * 12 }}
            onClick={() => toggle(it.id)}
            onContextMenu={(e) => {
              e.preventDefault()
              setMenuPos({ x: e.clientX, y: e.clientY })
              setMenu({ kind: 'item', id: it.id })
            }}
          >
            {open ? <ChevronDown size={13} className="shrink-0 text-muted-foreground" /> : <ChevronRight size={13} className="shrink-0 text-muted-foreground" />}
            {open ? <FolderOpen size={13} className="shrink-0 text-amber-500" /> : <Folder size={13} className="shrink-0 text-amber-500" />}
            <span className="min-w-0 flex-1 truncate">{it.name}</span>
            <span className="hidden items-center group-hover:flex">
              <IconButton size="sm" title={uiText('ApiSidebar.NewRequestInFolder')} onClick={(e) => { e.stopPropagation(); void createRequest(it.collectionId, it.id) }}>
                <FilePlus2 size={12} />
              </IconButton>
              <IconButton size="sm" title={uiText('Common.Rename')} onClick={(e) => { e.stopPropagation(); renameItem(it) }}>
                <Pencil size={12} />
              </IconButton>
              <IconButton size="sm" title={uiText('Common.Delete')} onClick={(e) => { e.stopPropagation(); void deleteItem(it) }}>
                <Trash2 size={12} />
              </IconButton>
            </span>
          </div>
          {open && kids.map((k) => renderItem(k, depth + 1))}
        </div>
      )
    }
    const cfg = it.data as { method?: string }
    return (
      <div
        key={it.id}
        className={cn('group flex h-[27px] cursor-pointer items-center gap-1.5 rounded-md pr-1 text-[12.5px] hover:bg-muted/70', activeRequestId === it.id && 'bg-accent text-accent-foreground')}
        style={{ paddingLeft: 8 + depth * 12 + 12 }}
        onClick={() => openRequest(it)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenuPos({ x: e.clientX, y: e.clientY })
          setMenu({ kind: 'item', id: it.id })
        }}
        title={`${cfg.method ?? 'GET'} · ${it.name}`}
      >
        <MethodTag method={cfg.method ?? 'GET'} />
        <span className="min-w-0 flex-1 truncate">{it.name}</span>
        <span className="hidden items-center group-hover:flex">
          <IconButton size="sm" title={uiText('Common.Copy')} onClick={(e) => { e.stopPropagation(); void duplicateItem(it) }}>
            <Copy size={12} />
          </IconButton>
          <IconButton size="sm" title={uiText('Common.Rename')} onClick={(e) => { e.stopPropagation(); renameItem(it) }}>
            <Pencil size={12} />
          </IconButton>
          <IconButton size="sm" title={uiText('Common.Delete')} onClick={(e) => { e.stopPropagation(); void deleteItem(it) }}>
            <Trash2 size={12} />
          </IconButton>
        </span>
      </div>
    )
  }

  const menuItem = menu?.kind === 'item' ? items.find((i) => i.id === menu.id) : null
  const menuCol = menu?.kind === 'collection' ? collections.find((c) => c.id === menu.id) : null

  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="API Collections">
        <IconButton size="sm" title={uiText('Common.Refresh')} onClick={() => { setLoading(true); bump() }}>
          <RefreshCw size={13} />
        </IconButton>
        <IconButton size="sm" title={uiText('ApiSidebar.ImportPostmanOrOpenapiFile')} onClick={() => setModal({ type: 'import' })}>
          <Upload size={13} />
        </IconButton>
        <IconButton size="sm" title={uiText('ApiSidebar.NewCollection')} onClick={() => setModal({ type: 'newCollection' })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {loading ? (
          <div className="flex items-center gap-2 p-3 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
        ) : collections.length === 0 ? (
          <Empty
            icon={<Globe size={28} />}
            title={uiText('ApiSidebar.NoApiCollections')}
            desc={uiText('ApiSidebar.AddACollectionOrImportA')}
            action={
              <div className="flex gap-2">
                <Button size="xs" variant="primary" onClick={() => setModal({ type: 'newCollection' })}>{uiText('ApiSidebar.NewCollection')}</Button>
                <Button size="xs" variant="outline" onClick={() => setModal({ type: 'import' })}>{uiText('Common.Import')}</Button>
              </div>
            }
          />
        ) : (
          collections.filter(c=>!scope||scope.collections.includes(c.id)).map((col) => {
            const open = expanded[col.id] !== false
            const roots = childrenOf.get(col.id + '::') ?? []
            return (
              <div key={col.id} className="mb-0.5">
                <div
                  className="group flex h-[30px] cursor-pointer items-center gap-1 rounded-md pr-1 text-[12.5px] font-medium hover:bg-muted/70"
                  onClick={() => setExpanded((e) => ({ ...e, [col.id]: !open }))}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenuPos({ x: e.clientX, y: e.clientY })
                    setMenu({ kind: 'collection', id: col.id })
                  }}
                  title={col.description || col.name}
                >
                  {open ? <ChevronDown size={13} className="shrink-0 text-muted-foreground" /> : <ChevronRight size={13} className="shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 truncate">{col.name}</span>
                  <span className="hidden items-center gap-0.5 group-hover:flex">
                    <IconButton size="sm" title={uiText('ApiSidebar.NewRequest')} onClick={(e) => { e.stopPropagation(); setExpanded((x) => ({ ...x, [col.id]: true })); void createRequest(col.id, null) }}>
                      <FilePlus2 size={13} />
                    </IconButton>
                    <IconButton size="sm" title={uiText('Common.NewFolder')} onClick={(e) => { e.stopPropagation(); setExpanded((x) => ({ ...x, [col.id]: true })); void createFolder(col.id, null) }}>
                      <FolderPlus size={13} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      title={uiText('ApiSidebar.More')}
                      onClick={(e) => {
                        e.stopPropagation()
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                        setMenuPos({ x: r.left - 120, y: r.bottom + 4 })
                        setMenu({ kind: 'collection', id: col.id })
                      }}
                    >
                      <MoreHorizontal size={13} />
                    </IconButton>
                  </span>
                </div>
                {open && (
                  <div>
                    {roots.length === 0 && <div className="py-1 pl-9 text-[11.5px] text-muted-foreground">{uiText('ApiSidebar.EmptyCollection')}</div>}
                    {roots.map((it) => renderItem(it, 1))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* 右键/更多菜单 */}
      {menu && (
        <Menu open onClose={() => setMenu(null)} style={{ left: menuPos.x, top: menuPos.y }}>
          {menuItem && menuItem.type === 'request' && (
            <>
              <button className="menu-item" onClick={() => { openRequest(menuItem); setMenu(null) }}><Send size={13} />  {uiText('ApiSidebar.Open')}</button>
              <button className="menu-item" onClick={() => { void duplicateItem(menuItem); setMenu(null) }}><Copy size={13} />  {uiText('Common.Copy')}</button>
              <button className="menu-item" onClick={() => { renameItem(menuItem); setMenu(null) }}><Pencil size={13} />  {uiText('Common.Rename')}</button>
              <button className="menu-item text-destructive" onClick={() => { void deleteItem(menuItem); setMenu(null) }}><Trash2 size={13} />  {uiText('Common.Delete')}</button>
            </>
          )}
          {menuItem && menuItem.type === 'folder' && (
            <>
              <button className="menu-item" onClick={() => { void createRequest(menuItem.collectionId, menuItem.id); setMenu(null) }}><FilePlus2 size={13} />  {uiText('ApiSidebar.NewRequest')}</button>
              <button className="menu-item" onClick={() => { void createFolder(menuItem.collectionId, menuItem.id); setMenu(null) }}><FolderPlus size={13} />  {uiText('ApiSidebar.NewSubfolder')}</button>
              <button className="menu-item" onClick={() => { renameItem(menuItem); setMenu(null) }}><Pencil size={13} />  {uiText('Common.Rename')}</button>
              <button className="menu-item text-destructive" onClick={() => { void deleteItem(menuItem); setMenu(null) }}><Trash2 size={13} />  {uiText('ApiSidebar.DeleteFolder')}</button>
            </>
          )}
          {menuCol && (
            <>
              <button className="menu-item" onClick={() => { void createRequest(menuCol.id, null); setMenu(null) }}><FilePlus2 size={13} />  {uiText('ApiSidebar.NewRequest')}</button>
              <button className="menu-item" onClick={() => { void createFolder(menuCol.id, null); setMenu(null) }}><FolderPlus size={13} />  {uiText('Common.NewFolder')}</button>
              <button className="menu-item" onClick={() => { setModal({ type: 'renameCollection', id: menuCol.id, value: menuCol.name }); setMenu(null) }}><Pencil size={13} />  {uiText('ApiSidebar.RenameCollection')}</button>
              <div className="my-1 h-px bg-border" />
              {menuCol && <button className="menu-item" onClick={() => { void exportCollection(menuCol, 'postman'); setMenu(null) }}><Download size={13} />  {uiText('ApiSidebar.ExportPostmanCollection')}</button>}
              {menuCol && <button className="menu-item" onClick={() => { void exportCollection(menuCol, 'openapi'); setMenu(null) }}><Download size={13} />  {uiText('ApiSidebar.GenerateOpenapi')}</button>}
              <div className="my-1 h-px bg-border" />
              <button className="menu-item text-destructive" onClick={() => { void deleteCollection(menuCol); setMenu(null) }}><Trash2 size={13} />  {uiText('ApiSidebar.DeleteCollection')}</button>
            </>
          )}
        </Menu>
      )}

      {/* 新建集合 / 重命名 */}
      <Modal
        open={modal?.type === 'newCollection' || modal?.type === 'renameCollection' || modal?.type === 'renameItem'}
        onClose={() => setModal(null)}
        title={modal?.type === 'newCollection' ? uiText('ApiSidebar.NewApiCollection') : modal?.type === 'renameItem' ? uiText('Common.Rename') : uiText('ApiSidebar.RenameCollection')}
        width={420}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setModal(null)}>{uiText('Common.Cancel')}</Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                const name = (modal?.value ?? '').trim()
                if (!name) return
                try {
                  if (modal?.type === 'newCollection') {
                    const c = await api.api.createCollection({ name })
                    setExpanded((e) => ({ ...e, [c.id]: true }))
                    toast('success', uiText('ApiSidebar.CollectionCreated'))
                  } else if (modal?.type === 'renameItem' && modal.id) {
                    await api.api.updateItem(modal.id, { name })
                  } else if (modal?.id) {
                    await api.api.updateCollection(modal.id, { name })
                  }
                  setModal(null)
                  bump()
                } catch (e) {
                  toast('error', errMsg(e))
                }
              }}
            >
              {uiText('Common.Ok')}</Button>
          </>
        }
      >
        <Field label={uiText('ApiSidebar.CollectionName')}>
          <Input
            autoFocus
            value={modal?.value ?? ''}
            onChange={(e) => setModal((m) => (m ? { ...m, value: e.target.value } : m))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const name = (modal?.value ?? '').trim()
                if (!name) return
                void (async () => {
                  if (modal?.type === 'newCollection') {
                    const c = await api.api.createCollection({ name })
                    setExpanded((x) => ({ ...x, [c.id]: true }))
                  } else if (modal?.type === 'renameItem' && modal.id) await api.api.updateItem(modal.id, { name })
                  else if (modal?.id) await api.api.updateCollection(modal.id, { name })
                  setModal(null)
                  bump()
                })()
              }
            }}
            placeholder={uiText('ApiSidebar.OrdersApi')}
          />
        </Field>
      </Modal>

      {/* 导入 */}
      <Modal
        open={modal?.type === 'import'}
        onClose={() => setModal(null)}
        title={uiText('ApiSidebar.ImportApiSpec')}
        width={620}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setModal(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="primary" size="md" loading={busy} disabled={!importText.trim()} onClick={() => void doImportFromText()}>
              {uiText('ApiSidebar.ImportFromClipboard')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              className="flex items-center gap-2.5 rounded-lg border border-border bg-panel p-3 text-left hover:border-primary/50 hover:bg-accent"
              disabled={busy}
              onClick={() => void doImportFromFile('postman')}
            >
              <FileUp size={18} className="text-primary" />
              <div>
                <div className="text-[12.5px] font-medium">{uiText('ApiSidebar.SelectPostmanCollection')}</div>
                <div className="text-[11px] text-muted-foreground">{uiText('ApiSidebar.VJsonWithScriptsAndVariables')}</div>
              </div>
            </button>
            <button
              className="flex items-center gap-2.5 rounded-lg border border-border bg-panel p-3 text-left hover:border-primary/50 hover:bg-accent"
              disabled={busy}
              onClick={() => void doImportFromFile('openapi')}
            >
              <FileUp size={18} className="text-primary" />
              <div>
                <div className="text-[12.5px] font-medium">{uiText('ApiSidebar.SelectOpenapiSwaggerFile')}</div>
                <div className="text-[11px] text-muted-foreground">OpenAPI 3.x · Swagger 2.0 · JSON/YAML</div>
              </div>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-muted-foreground">{uiText('ApiSidebar.OrPasteText')}</span>
            <select className="field h-7 w-[170px] text-[12px]" value={importKind} onChange={(e) => setImportKind(e.target.value as 'postman' | 'openapi')}>
              <option value="postman">Postman Collection v2.x</option>
              <option value="openapi">OpenAPI 3.x / Swagger 2.0（JSON/YAML）</option>
            </select>
          </div>
          <Textarea rows={9} className="field-mono text-[12px]" value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={uiText('ApiSidebar.PasteJsonOrYaml')} />
          {importKind === 'postman' && (
            <div className="text-[11.5px] leading-relaxed text-muted-foreground">
              {uiText('ApiSidebar.ImportPostmanVFoldersRequestsVariables')}</div>
          )}
        </div>
      </Modal>
    </div>
  )
}