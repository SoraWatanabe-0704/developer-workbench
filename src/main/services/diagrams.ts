import type { LocalDatabase } from '../infrastructure/database'
import { page, key, type Page, type Entry, type Version } from '../../shared/diagram'

export class DiagramStore {
  constructor(private db: LocalDatabase) {
    db.db.exec(
      'CREATE TABLE IF NOT EXISTS diagrams (id TEXT PRIMARY KEY, title TEXT, project TEXT, mode TEXT, revision INTEGER, updated INTEGER, shelf INTEGER, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS diagram_versions (id TEXT, revision INTEGER, updated INTEGER, body TEXT NOT NULL, PRIMARY KEY(id,revision), FOREIGN KEY(id) REFERENCES diagrams(id) ON DELETE CASCADE)'
    )
  }
  list() {
    return this.db
      .all<Entry>('SELECT id,title,project,mode,revision,updated,shelf FROM diagrams ORDER BY updated DESC')
      .map((x) => ({ ...x, shelf: !!x.shelf }))
  }
  history(id: string) {
    return this.db.all<Version>('SELECT revision,updated FROM diagram_versions WHERE id=? ORDER BY revision DESC', key(id))
  }
  get(id: string, revision?: number): Page | null {
    const row =
      revision === undefined
        ? this.db.get<{ body: string }>('SELECT body FROM diagrams WHERE id=?', key(id))
        : this.db.get<{ body: string }>('SELECT body FROM diagram_versions WHERE id=? AND revision=?', key(id), revision)
    return row ? JSON.parse(row.body) : null
  }
  save(input: Page, checkpoint = false) {
    const p = page(input)
    return this.db.db.transaction(() => {
      const old = this.db.get<Version>('SELECT revision,updated FROM diagrams WHERE id=?', p.id)
      if ((old?.revision ?? 0) !== p.revision) throw Error('Revision conflict · 图表已在其他窗口更新或删除，请另存副本')
      p.revision++
      p.updated = Date.now()
      const json = JSON.stringify(p)
      if (Buffer.byteLength(json) > 4 * 1024 * 1024) throw Error('Diagram exceeds 4 MiB')
      this.db.run(
        'INSERT INTO diagrams VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,project=excluded.project,mode=excluded.mode,revision=excluded.revision,updated=excluded.updated,shelf=excluded.shelf,body=excluded.body',
        p.id,
        p.title,
        p.project,
        p.mode,
        p.revision,
        p.updated,
        Number(p.shelf),
        json
      )
      const last = this.db.get<Version>('SELECT revision,updated FROM diagram_versions WHERE id=? ORDER BY revision DESC LIMIT 1', p.id)
      if (!p.shelf && (checkpoint || !last || p.updated - last.updated >= 60000)) {
        this.db.run('INSERT INTO diagram_versions VALUES(?,?,?,?)', p.id, p.revision, p.updated, json)
        this.db.run(
          'DELETE FROM diagram_versions WHERE id=? AND revision NOT IN (SELECT revision FROM diagram_versions WHERE id=? ORDER BY revision DESC LIMIT 30)',
          p.id,
          p.id
        )
      }
      return { revision: p.revision, updated: p.updated }
    })()
  }
  remove(id: string, revision: number) {
    if (!this.db.run('DELETE FROM diagrams WHERE id=? AND revision=?', key(id), revision).changes) throw Error('Revision conflict')
    return true
  }
}
