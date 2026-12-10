import { DatabaseSync } from 'node:sqlite';

type Node = { id: string; kind: string; parentId?: string | null };
type Entry<T> = { node?: T; path?: string; parentId?: string | null };
/** Hot metadata and ancestor breadcrumbs share one budget. Cold receipts authorize
 * only IDs already observed in this view, without retaining raw metadata in V8. */
export class NativeNodeCache<T extends Node> {
  private hot = new Map<string, Entry<T>>();
  private pinned = new Set<string>();
  private cold?: {
    db: DatabaseSync;
    put: ReturnType<DatabaseSync['prepare']>;
    find: ReturnType<DatabaseSync['prepare']>;
  };
  constructor(
    private readonly identity: (node: T) => string,
    private readonly limit = 32_000,
  ) {}
  private read(id: string) {
    const entry = this.hot.get(id);
    if (entry) {
      this.hot.delete(id);
      this.hot.set(id, entry);
    }
    return entry;
  }
  get(id: string) {
    return this.read(id)?.node;
  }
  has(id: string) {
    return !!this.read(id)?.node;
  }
  isDirectory(id: string) {
    const entry = this.read(id);
    return !!entry && (!entry.node || entry.node.kind === 'dir');
  }
  path(id: string) {
    return this.read(id)?.path;
  }
  set(id: string, node: T, path?: string, parentId?: string) {
    const previous = this.hot.get(id);
    this.insert(id, {
      node,
      path: path ?? previous?.path,
      parentId: node.parentId ?? parentId ?? previous?.parentId,
    });
  }
  directory(id: string, parentId?: string) {
    const existing = this.read(id);
    if (!existing) this.insert(id, { parentId });
    else if (!existing.parentId) existing.parentId = parentId;
  }
  private insert(id: string, entry: Entry<T>) {
    this.hot.delete(id);
    this.hot.set(id, entry);
    if (this.hot.size <= this.limit) return;
    for (const [key, old] of this.hot) {
      if (this.pinned.has(key)) continue;
      if (!this.cold) {
        // SQLite owns and deletes this private temporary file at close.
        const db = new DatabaseSync('');
        db.exec(
          'PRAGMA cache_size=-512; PRAGMA journal_mode=OFF; CREATE TABLE seen(id TEXT PRIMARY KEY, identity TEXT NOT NULL) WITHOUT ROWID; BEGIN',
        );
        this.cold = {
          db,
          put: db.prepare('INSERT OR REPLACE INTO seen VALUES(?,?)'),
          find: db.prepare('SELECT identity FROM seen WHERE id=?'),
        };
      }
      this.cold.put.run(key, old.node ? this.identity(old.node) : 'dir');
      this.hot.delete(key);
      break;
    }
  }
  receipt(id: string) {
    return this.cold?.find.get(id)?.identity as string | undefined;
  }
  pin(id: string) {
    this.pinned.clear();
    while (id && this.pinned.size < this.limit - 1 && !this.pinned.has(id)) {
      const entry = this.read(id);
      if (!entry) break;
      this.pinned.add(id);
      id = entry.parentId ?? '';
    }
  }
  refresh(mark: (node: T) => void) {
    this.pinned.clear();
    for (const [id, entry] of this.hot) {
      if (!id.startsWith('folder:')) this.hot.delete(id);
      else {
        entry.path = undefined;
        if (entry.node) mark(entry.node);
      }
    }
    this.cold?.db.exec("DELETE FROM seen WHERE id NOT GLOB 'folder:*'");
  }
  clear() {
    this.hot.clear();
    this.pinned.clear();
    this.cold?.db.close();
    this.cold = undefined;
  }
}
