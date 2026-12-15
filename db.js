import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

export const digest = token => createHash('sha256').update(token).digest('hex');
export function storage(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive:true, mode:0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA cache_size=-2048;
    PRAGMA wal_autocheckpoint=256;
    PRAGMA journal_size_limit=2097152;
    PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS eviction ON cache(expires);
    CREATE TABLE IF NOT EXISTS library (
      owner TEXT NOT NULL, id TEXT NOT NULL, media TEXT NOT NULL,
      saved INTEGER NOT NULL DEFAULT 0, video TEXT, seconds INTEGER DEFAULT 0,
      viewed INTEGER, updated INTEGER NOT NULL, PRIMARY KEY(owner,id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS latest ON library(owner,updated DESC);
    PRAGMA user_version=1;
  `);
  const get = db.prepare('SELECT * FROM cache WHERE key=?');
  const put = db.prepare('INSERT OR REPLACE INTO cache VALUES(?,?,?)');
  const prune = db.prepare('DELETE FROM cache WHERE key IN (SELECT key FROM cache ORDER BY expires DESC LIMIT -1 OFFSET 240)');
  const list = db.prepare('SELECT * FROM library WHERE owner=? ORDER BY updated DESC LIMIT 200');
  const trim = db.prepare('DELETE FROM library WHERE owner=? AND id IN (SELECT id FROM library WHERE owner=? ORDER BY updated DESC LIMIT -1 OFFSET 200)');
  const remove = db.prepare('DELETE FROM library WHERE owner=? AND id=?');
  const clear = db.prepare('DELETE FROM library WHERE owner=?');
  const save = db.prepare(`INSERT INTO library(owner,id,media,saved,updated) VALUES(?,?,?,?,?)
    ON CONFLICT(owner,id) DO UPDATE SET saved=excluded.saved, updated=excluded.updated`);
  const watch = db.prepare(`INSERT INTO library(owner,id,media,video,seconds,viewed,updated) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(owner,id) DO UPDATE SET video=excluded.video,seconds=excluded.seconds,viewed=excluded.viewed,updated=excluded.updated`);
  const cleanup = db.prepare('DELETE FROM library WHERE owner=? AND id=? AND saved=0 AND viewed IS NULL');
  return {
    db,
    read(key){return get.get(key)},
    put(key,value,ttl) {
      if (Buffer.byteLength(value)>128000) return;
      put.run(key,value,Date.now()+ttl);
      prune.run();
    },
    list(owner) {
      return list.all(owner).map(r=>({...JSON.parse(r.media),saved:!!r.saved,video:r.video,seconds:r.seconds,viewed:r.viewed}));
    },
    update(owner,{op,media,video,seconds,saved}) {
      if(op==='clear') return clear.run(owner);
      const now=Date.now(), id=media.id, item=JSON.stringify(media);
      if(op==='remove') return remove.run(owner,id);
      if(op==='save') {
        save.run(owner,id,item,Number(!!saved),now);
        if (!saved) cleanup.run(owner,id);
      } else watch.run(owner,id,item,video,seconds,now,now);
      trim.run(owner,owner);
    }
  };
}
