import type { Terminal } from '@xterm/xterm'
import { safePath, quoteSh } from '@shared/terminal'
import { api, uid } from '../lib/utils'
import { tr } from '../lib/dbText'
import { useApp } from '../store/appStore'
import { error, studio, useStudio } from '../studio/state'
import type { Session } from './session'
import { mapCells, parseListing } from './highlights'
export const fileName = (path: string) => path.split(/[\\/]/).pop() || path
export function pathOf(s: Session, path: string) {
  if (!safePath(path)) throw Error('Invalid path')
  if (/^(?:\/|[a-zA-Z]:[\\/])/.test(path)) return path
  const cwd = s.get().cwd
  if (!cwd) throw Error(tr('请先定位工作目录', 'Locate working directory first'))
  return cwd.replace(/[\\/]$/, '') + '/' + path
}
export function sftp(s: Session, path: string, follow = false) {
  const app = useApp.getState()
  if (!s.cid) return
  const tab = app.openTab({
    type: 'sftp',
    title: 'SFTP · ' + s.name,
    params: { connectionId: s.cid, path: path || '.', followTerminal: follow ? s.id : undefined },
    dedupeKey: 'sftp:' + s.cid + (follow ? ':' + s.id : '')
  })
  if (follow && app.activeTabId) {
    app.setActiveTab(app.activeTabId)
    useStudio.setState({ split: tab, vertical: false, max: false })
    s.set({ follow: true })
  }
}
export function forward(s: Session, port: number) {
  if (!s.cid || !Number.isInteger(port) || port < 1 || port > 65535) return
  useApp.getState().openTab({
    type: 'ssh-forwards',
    title: s.name + ' · :' + port,
    params: { connectionId: s.cid, forwardPort: port },
    dedupeKey: 'ssh-forwards'
  })
}
export async function openFile(s: Session, path: string, line?: number, edit = false) {
  const full = pathOf(s, path)
  const info = s.cid ? await api.sftp.stat(s.cid, full) : await api.sftp.localStat(full)
  if (!info) throw Error('File not found: ' + path)
  if (info.type === 'directory') {
    if (s.cid) sftp(s, full)
    else {
      const msg = await api.terminal.reveal(full)
      if (msg) throw Error(msg)
    }
  } else if (s.cid && !edit && /\.log(?:\.\d+)?$/i.test(full)) studio('logs', full, s.cid)
  else
    useApp.getState().openTab({
      type: 'file-editor',
      title: fileName(full),
      params: { connectionId: s.cid, path: full, fileLine: line },
      dedupeKey: JSON.stringify(['file', s.cid, full, line])
    })
}
export async function upload(s: Session, dir: string, files?: string[]) {
  if (!s.cid) return
  const chosen = files || (await api.dialog.pickFiles())
  if (!chosen.length) return
  if (!s.get().cwd && dir === '.') await s.refreshDirectory()
  const remote = pathOf(s, dir)
  const destinations = chosen.map((f) => remote.replace(/\/$/, '') + '/' + fileName(f))
  if (
    !(await useApp.getState().confirm({
      title: tr('上传到 ', 'Upload to ') + s.name,
      message: tr('同名文件将被覆盖，请核对目标路径。', 'Existing files may be overwritten.'),
      details: destinations,
      tone: 'danger',
      requireCheck: tr('已核对远程目录', 'I checked the destination')
    }))
  )
    return
  for (const [i, file] of chosen.entries()) await api.sftp.upload(s.cid, file, destinations[i], uid('upload_'))
  useApp.getState().toast('success', tr('上传完成', 'Upload complete'))
}
export async function downloadFile(s: Session, path: string) {
  if (!s.cid) return
  const to = await api.dialog.pickSavePath(fileName(path))
  if (to) await api.sftp.download(s.cid, pathOf(s, path), to, uid('download_'))
}
async function activate(s: Session, text: string) {
  const port = text.match(/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|\*)\:(\d+)$/)
  if (port) {
    if (s.cid) forward(s, +port[1])
    else if (+port[1] <= 65535) window.open('http://localhost:' + port[1], '_blank')
  } else if (/^[a-f0-9]{7,40}$/i.test(text)) {
    const cwd = s.get().cwd
    if (!safePath(cwd)) throw Error(tr('请先定位工作目录', 'Locate working directory first'))
    const output = s.cid
      ? (await api.ssh.exec(s.cid, 'git -C ' + quoteSh(cwd) + ' show --no-ext-diff --no-textconv --stat ' + text, true, false)).stdout
      : await api.studio.run({ type: 'git', args: ['show', text], target: cwd })
    studio('notes', output)
  } else {
    const m = text.match(/^(.+?):(\d+)(?::\d+)?$/)
    await openFile(s, m ? m[1] : text, m ? Number(m[2]) : undefined)
  }
}
export function addLinks(term: Terminal, s: Session) {
  return term.registerLinkProvider({
    provideLinks(row, cb) {
      const b = term.buffer.active,
        line = b.getLine(row - 1)
      if (!line || b.type !== 'normal' || !s.prefs.links || s.prefs.mode === 'native') {
        cb(undefined)
        return
      }
      const { text, cells } = mapCells(line)
      const re =
        /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|\*):\d{1,5}\b|\b[a-fA-F0-9]{7,40}\b|(?:[a-zA-Z]:[\\/]|\.{0,2}\/)[^\s<>"'()]+|[\w.\-\u0080-\uffff]+\.[\w-]+(?::\d+(?::\d+)?)?|[\w.-]+\/(?:[\w.-]+\/?)*/gu
      const links = []
      const listing = parseListing(text)
      if (listing) {
        const { start, end, name } = listing
        links.push({
          text: name,
          range: { start: { x: cells[start] + 1, y: row }, end: { x: cells[end], y: row } },
          activate: (e: MouseEvent) => {
            if (e.ctrlKey || e.metaKey) void openFile(s, name).catch(error)
          },
          hover: () => {
            s.hover = name
          },
          leave: () => {
            s.hover = ''
          }
        })
      }
      for (const m of text.matchAll(re)) {
        const start = m.index!,
          token = m[0].replace(/[,;:]+$/, '')
        if (listing && start < listing.end && start + token.length > listing.start) continue
        if (!token || /\S*:\/\/\S*$/.test(text.slice(0, start + 1)) || (start > 0 && !/[\s(="'\[]/.test(text[start - 1]))) continue
        links.push({
          text: token,
          range: { start: { x: cells[start] + 1, y: row }, end: { x: cells[start + token.length], y: row } },
          activate: (e: MouseEvent) => {
            if (e.ctrlKey || e.metaKey) void activate(s, token).catch(error)
          },
          hover: () => {
            s.hover = token
          },
          leave: () => {
            s.hover = ''
          }
        })
      }
      cb(links)
    }
  })
}
