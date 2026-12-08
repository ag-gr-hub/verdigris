// The disposable SQLite FTS5 index over a store's Markdown: opening it (on disk, or
// in memory when the store is read-only), refreshing it from file signatures, and
// searching it with optional query expansion.

import { existsSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Finding, FindingType, SearchHit, SearchOptions, Task } from './types.ts';
import { expandQuery, spelledOut, StemIndex, type Lexicon } from './expand.ts';
import { FINDINGS_FILE, SUMMARY_FILE, TASKS_FILE } from './layout.ts';
import { decayFactor, matchTerm, queryWords, SEARCH_TEXT_WEIGHT, variantTerm } from './scoring.ts';

const SCHEMA_VERSION = '4';

interface IndexRow {
  body: string; project: string; kind: SearchHit['kind']; id: string;
  type: string; status: string; created: string; pinned: string;
}

// What the index needs from the store that owns it.
export interface IndexHost {
  root: string;
  store: {
    listProjects(): string[];
    getSummary(project: string): string | undefined;
    getFindings(project: string): Finding[];
    getTasks(project: string): Task[];
  };
  now(): Date;
  indexPath(): string;   // checked to lie inside the store
  writable(): boolean;
  prepare(): void;       // create the root and its .gitignore
}

export class SearchIndex {
  private db: DatabaseSync | undefined;
  private memoryIndex = false;
  private generation = 0;
  private stemCache?: { generation: number; stems: StemIndex };

  // A plain field, not a parameter property: type stripping cannot run those.
  private readonly host: IndexHost;

  constructor(host: IndexHost) {
    this.host = host;
  }


  private static createSchema(db: DatabaseSync): void {
    db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    const v = db.prepare("SELECT v FROM meta WHERE k = 'schema'").get() as { v: string } | undefined;
    if (v?.v === SCHEMA_VERSION) return;
    db.exec('DROP TABLE IF EXISTS entries');
    db.exec('DELETE FROM meta');
    db.exec(`CREATE VIRTUAL TABLE entries USING fts5(
      body, project UNINDEXED, kind UNINDEXED, id UNINDEXED, type UNINDEXED,
      status UNINDEXED, created UNINDEXED, pinned UNINDEXED, tokenize = 'porter unicode61')`);
    db.prepare("INSERT INTO meta (k, v) VALUES ('schema', ?)").run(SCHEMA_VERSION);
  }

  private openFileDb(): DatabaseSync {
    const path = this.host.indexPath();
    const open = () => {
      const db = new DatabaseSync(path);
      try {
        db.exec('PRAGMA busy_timeout = 2000');
        db.exec('PRAGMA journal_mode = WAL');
        SearchIndex.createSchema(db);
        return db;
      } catch (e) {
        db.close();
        throw e;
      }
    };
    try {
      return open();
    } catch {
      // The index is disposable; start over if it is unreadable.
      for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(path + suffix); } catch { /* ignore */ } }
      return open();
    }
  }

  private openMemoryDb(): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    SearchIndex.createSchema(db);
    return db;
  }

  // On a store we cannot write to, nothing is written: the index lives in memory
  // for this process and is built from the markdown on first use.
  private openDb(): DatabaseSync {
    if (this.db) return this.db;
    if (this.host.writable()) {
      try { this.host.prepare(); } catch { /* .gitignore is a convenience */ }
      try {
        this.db = this.openFileDb();
        this.memoryIndex = false;
        return this.db;
      } catch { /* fall back below */ }
    }
    this.db = this.openMemoryDb();
    this.memoryIndex = true;
    return this.db;
  }

  /** True when the index could not be stored on disk and is held in memory. */
  get inMemory(): boolean { return this.memoryIndex; }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  // Cheap per-project fingerprint of the source files; inode catches atomic renames.
  private signatures(): Map<string, string> {
    const out = new Map<string, string>();
    for (const p of this.host.store.listProjects()) {
      let sig = '';
      for (const f of [SUMMARY_FILE, FINDINGS_FILE, TASKS_FILE]) {
        try {
          const st = statSync(join(this.host.root, p, f));
          sig += `${f}:${st.ino}:${st.size}:${st.mtimeMs};`;
        } catch { /* missing file */ }
      }
      out.set(p, sig);
    }
    return out;
  }

  private projectRows(project: string): IndexRow[] {
    const rows: IndexRow[] = [];
    let summary: string | undefined;
    let findings: Finding[];
    let tasks: Task[];
    try {
      summary = this.host.store.getSummary(project);
      findings = this.host.store.getFindings(project);
      tasks = this.host.store.getTasks(project);
    } catch {
      return rows; // unreadable or escapes the store: leave it out of the index
    }
    if (summary?.trim()) {
      rows.push({ body: summary, project, kind: 'doc', id: `${project}/${SUMMARY_FILE}`, type: '', status: '', created: '', pinned: '' });
    }
    for (const f of findings) {
      rows.push({ body: f.text, project, kind: 'finding', id: f.id, type: f.type ?? '', status: f.suggested ? 'suggested' : f.status, created: f.created, pinned: f.pinned ? '1' : '' });
    }
    for (const t of tasks) {
      if (t.done) continue;
      rows.push({ body: t.text, project, kind: 'task', id: t.id, type: '', status: '', created: t.created, pinned: '' });
    }
    return rows;
  }

  // Re-indexes only projects whose files changed since the last refresh (all of them when full).
  private refresh(db: DatabaseSync, full: boolean): void {
    const current = this.signatures();
    const stored = new Map(
      (db.prepare("SELECT k, v FROM meta WHERE k LIKE 'sig:%'").all() as unknown as { k: string; v: string }[])
        .map((r) => [r.k.slice(4), r.v]),
    );
    const changed = [...current].filter(([p, sig]) => full || stored.get(p) !== sig).map(([p]) => p);
    const removed = [...stored.keys()].filter((p) => !current.has(p));
    if (!changed.length && !removed.length && !full) return;
    this.generation++;

    db.exec('BEGIN IMMEDIATE');
    try {
      const delRows = db.prepare('DELETE FROM entries WHERE project = ?');
      const delSig = db.prepare('DELETE FROM meta WHERE k = ?');
      const setSig = db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)');
      const ins = db.prepare('INSERT INTO entries (body, project, kind, id, type, status, created, pinned) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      if (full) {
        db.exec('DELETE FROM entries');
        db.exec("DELETE FROM meta WHERE k LIKE 'sig:%'");
      }
      for (const p of removed) { delRows.run(p); delSig.run(`sig:${p}`); }
      for (const p of changed) {
        if (!full) delRows.run(p);
        for (const r of this.projectRows(p)) ins.run(r.body, r.project, r.kind, r.id, r.type, r.status, r.created, r.pinned);
        setSig.run(`sig:${p}`, current.get(p)!);
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* nothing to roll back */ }
      throw e;
    }
  }

  // Refreshes the index; if the on-disk copy refuses writes, switches to memory.
  private freshDb(full = false): DatabaseSync {
    const db = this.openDb();
    try {
      this.refresh(db, full);
      return db;
    } catch (e) {
      if (this.memoryIndex) throw e;
      this.close();
      this.db = this.openMemoryDb();
      this.memoryIndex = true;
      this.refresh(this.db, true);
      return this.db;
    }
  }

  reindex(): void {
    this.freshDb(true);
  }

  // Answers expansion's questions from the index. Only a word that matches nothing
  // loads the term list, and that is kept until the index changes.
  private lexicon(db: DatabaseSync): Lexicon {
    const hit = db.prepare('SELECT 1 FROM entries WHERE entries MATCH ? LIMIT 1');
    const bodies = db.prepare('SELECT body FROM entries WHERE entries MATCH ? LIMIT 50');
    const seen = new Map<string, boolean>();
    return {
      known: (w) => {
        if (!seen.has(w)) seen.set(w, hit.get(matchTerm(w)) !== undefined);
        return seen.get(w)!;
      },
      near: (w) => {
        if (this.stemCache?.generation !== this.generation) {
          db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS temp.entry_terms USING fts5vocab(main, entries, row)');
          const rows = db.prepare('SELECT term, doc FROM temp.entry_terms').all() as { term: string; doc: number }[];
          this.stemCache = { generation: this.generation, stems: new StemIndex(rows) };
        }
        return this.stemCache.stems.near(w);
      },
      abbreviationsOf: (w) => {
        if (w.length > 10) return [];
        const out = new Set<string>();
        for (const { body } of bodies.all(`"${w}"`) as { body: string }[]) for (const long of spelledOut(body, w)) out.add(long);
        return [...out];
      },
    };
  }

  // How much of the query each candidate answers, from 0 to 1. Every query word is
  // a concept weighted by how rare it is in the store; a candidate earns the weight
  // of the best variant of that concept it contains.
  private coverage(db: DatabaseSync, concepts: ReturnType<typeof expandQuery>, rowids: number[]): Map<number, number> {
    const total = Math.max(1, (db.prepare('SELECT count(*) AS n FROM entries').get() as { n: number }).n);
    // One pass per variant over its posting list gives both how common the concept
    // is and which candidates hold it.
    const rows = db.prepare('SELECT rowid AS rid FROM entries WHERE entries MATCH ?');
    const wanted = new Set(rowids);
    const earned = new Map<number, number>();
    let possible = 0;
    for (const c of concepts) {
      const holders = new Set<number>();
      const best = new Map<number, number>();
      for (const v of c.variants) {
        for (const { rid } of rows.all(variantTerm(v)) as { rid: number }[]) {
          holders.add(rid);
          if (wanted.has(rid)) best.set(rid, Math.max(best.get(rid) ?? 0, v.weight));
        }
      }
      const idf = Math.log(1 + total / Math.max(1, holders.size));
      possible += idf;
      for (const [rid, w] of best) earned.set(rid, (earned.get(rid) ?? 0) + idf * w);
    }
    for (const [rid, e] of earned) earned.set(rid, possible ? e / possible : 0);
    return earned;
  }

  // Scores are in (0, 1]. Text relevance is divided by the best relevance among the
  // matches for this query, so it is 1 for the strongest match whatever the size or
  // make-up of the store. With expansion (the default) text relevance is half bm25
  // over the expanded query and half coverage: the share of the query's words, each
  // weighted by rarity, that a match holds directly or through a variant. With
  // expand: false it is bm25 over the query's own words alone. It is then multiplied by the age decay
  // (findings only, 0.05..1) and by 0.5 for contradicted findings. The most
  // relevant hit therefore scores exactly its own weight: 1 for docs, tasks and
  // fresh or never-decaying findings, as low as 0.025 for an old contradicted one.
  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    const words = queryWords(query);
    if (!words.length) return [];
    if (!existsSync(this.host.root)) return [];
    const limit = Math.max(1, Math.min(opts.limit ?? 10, 200));
    const db = this.freshDb();
    const expand = opts.expand !== false;
    const concepts = expand ? expandQuery(words, this.lexicon(db)) : [];
    const match = expand ? [...new Set(concepts.flatMap((c) => c.variants.map(variantTerm)))].slice(0, 48).join(' OR ') : words.map(matchTerm).join(' OR ');

    const where = ['entries MATCH ?'];
    const args: (string | number)[] = [match];
    if (opts.project) { where.push('project = ?'); args.push(opts.project); }
    // Suggestions wait for someone to approve them before search, and so the hooks, see them.
    where.push("status != 'suggested'");
    if (opts.type) { where.push("kind = 'finding' AND type = ?"); args.push(opts.type); }
    if (opts.status) { where.push("kind = 'finding' AND status = ?"); args.push(opts.status); }
    else if (!opts.includeHistory) where.push("status NOT IN ('superseded', 'retracted')");
    args.push(Math.max(50, limit * 5));

    const rows = db.prepare(
      `SELECT rowid AS rid, id, project, kind, type, status, created, pinned, body,
              snippet(entries, 0, '', '', '…', 24) AS snip, bm25(entries) AS rank
       FROM entries WHERE ${where.join(' AND ')} ORDER BY rank LIMIT ?`,
    ).all(...args) as unknown as (IndexRow & { rid: number; snip: string; rank: number })[];
    if (!rows.length) return [];

    // bm25 is negative, lower is better. A term found in half the rows or more
    // gets a near-zero weight, so only the ratio to the best match is meaningful.
    const bm25 = (r: { rank: number }) => Math.max(-r.rank, 1e-12);
    const bestBm25 = Math.max(...rows.map(bm25));
    const cover = expand ? this.coverage(db, concepts, rows.map((r) => r.rid)) : undefined;
    const relevance = (r: { rid: number; rank: number }) =>
      cover ? SEARCH_TEXT_WEIGHT * (bm25(r) / bestBm25) + (1 - SEARCH_TEXT_WEIGHT) * (cover.get(r.rid) ?? 0) : bm25(r);
    const best = Math.max(...rows.map(relevance), 1e-12);
    const now = this.host.now();
    const hits = rows.map((r): SearchHit => {
      const type = (r.type || undefined) as FindingType | undefined;
      let score = Math.min(1, relevance(r) / best);
      // Pinned findings are truths: they never decay.
      if (r.kind === 'finding') {
        if (!r.pinned) score *= decayFactor(type, r.created, now);
        if (r.status === 'contradicted') score *= 0.5;
      }
      const hit: SearchHit = {
        id: r.id,
        project: r.project,
        kind: r.kind,
        snippet: r.body.length <= 300 ? r.body.trim() : r.snip.replace(/\s+/g, ' ').trim(),
        score,
      };
      if (type) hit.type = type;
      if (r.created) hit.created = r.created;
      if (r.pinned) hit.pinned = true;
      return hit;
    });
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return hits.slice(0, limit);
  }
}
