import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { assertSafeUrl, envInt, readLimitedText, safeFetch } from './net.ts';
import type { GetCredential } from './nodes.ts';
import { ID } from './store.ts';

export class KnowledgeNotFoundError extends Error {}
export class KnowledgeValidationError extends Error {}

export type KnowledgeEmbeddingConfig = {
  provider: 'openai' | 'ollama' | 'custom-url';
  model: string;
  baseUrl?: string;
  credential?: string;
};

export type CollectionMeta = {
  name: string;
  description?: string;
  embedding?: KnowledgeEmbeddingConfig;
};

export type KnowledgeCollectionSummary = {
  id: string;
  name: string;
  description?: string;
  docCount: number;
  chunkCount: number;
  hasEmbedding: boolean;
  embedding?: KnowledgeEmbeddingConfig;
};

export type KnowledgeDocSummary = {
  docId: string;
  chunkCount: number;
  updatedAt: string;
};

export type KnowledgeDocDetail = {
  collectionId: string;
  docId: string;
  content: string;
  chunkCount: number;
  updatedAt: string;
};

export type KnowledgeChunkResult = {
  docId: string;
  heading: string;
  content: string;
  score: number;
};

export type KnowledgeSearchResult = {
  context: string;
  chunks: KnowledgeChunkResult[];
};

const EmbeddingConfigSchema = z.strictObject({
  provider: z.enum(['openai', 'ollama', 'custom-url']),
  model: z.string().trim().min(1, 'model embedding wajib diisi'),
  baseUrl: z.url('baseUrl embedding harus URL valid').optional(),
  credential: z.string().trim().min(1).optional(),
});

const CollectionMetaSchema = z.strictObject({
  name: z.string().trim().min(1, 'nama koleksi wajib diisi'),
  description: z.string().optional(),
  embedding: EmbeddingConfigSchema.optional(),
});

export function validateCollectionId(collectionId: string): string {
  if (!ID.test(collectionId)) {
    throw new KnowledgeValidationError(`id koleksi tidak valid: "${collectionId}"`);
  }
  return collectionId;
}

export function validateDocId(docId: string): string {
  if (!ID.test(docId) || docId === '_meta') {
    throw new KnowledgeValidationError(`id dokumen tidak valid: "${docId}"`);
  }
  return docId;
}

export function parseCollectionMeta(raw: unknown): CollectionMeta {
  const parsed = CollectionMetaSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new KnowledgeValidationError(`${first.path.join('.') || '(root)'}: ${first.message}`);
  }
  const meta = parsed.data;
  if (meta.embedding) {
    if (meta.embedding.provider === 'custom-url' && !meta.embedding.baseUrl) {
      throw new KnowledgeValidationError('provider embedding "custom-url" butuh baseUrl');
    }
    if (meta.embedding.provider === 'openai' && !meta.embedding.credential) {
      throw new KnowledgeValidationError('provider embedding "openai" butuh credential');
    }
  }
  return meta;
}

function embeddingSignature(emb?: KnowledgeEmbeddingConfig): string {
  return emb ? `${emb.provider}|${emb.model}|${emb.baseUrl ?? ''}` : '';
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function writeAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

// ---------- Chunking Markdown Deterministik ----------

export type MarkdownChunk = {
  heading: string;
  content: string;
};

function splitLongText(text: string, limit: number, overlap: number): string[] {
  if (text.length <= limit) return [text];
  const pieces: string[] = [];
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  let cur = '';
  const pushPiece = (p: string) => {
    const trimmed = p.trim();
    if (trimmed) pieces.push(trimmed);
  };

  for (const para of paras) {
    if (para.length > limit) {
      if (cur) {
        pushPiece(cur);
        cur = '';
      }
      const lines = para.split('\n');
      let buf = '';
      for (const line of lines) {
        if (line.length > limit) {
          if (buf) {
            pushPiece(buf);
            buf = '';
          }
          let start = 0;
          while (start < line.length) {
            const end = Math.min(start + limit, line.length);
            pushPiece(line.slice(start, end));
            if (end >= line.length) break;
            start = Math.max(start + 1, end - overlap);
          }
        } else if (!buf) {
          buf = line;
        } else if (buf.length + 1 + line.length <= limit) {
          buf = `${buf}\n${line}`;
        } else {
          pushPiece(buf);
          const tail = overlap > 0 ? buf.slice(-overlap).trimStart() : '';
          buf = tail && tail.length + 1 + line.length <= limit ? `${tail}\n${line}` : line;
        }
      }
      if (buf) pushPiece(buf);
      continue;
    }

    if (!cur) {
      cur = para;
    } else if (cur.length + 2 + para.length <= limit) {
      cur = `${cur}\n\n${para}`;
    } else {
      pushPiece(cur);
      const tail = overlap > 0 ? cur.slice(-overlap).trimStart() : '';
      cur = tail && tail.length + 2 + para.length <= limit ? `${tail}\n\n${para}` : para;
    }
  }
  if (cur) pushPiece(cur);
  return pieces;
}

/**
 * Pecah dokumen Markdown berdasarkan hierarki heading (mengabaikan heading di dalam blok kode fenced)
 * serta memotong section panjang per paragraf dengan overlap deterministik.
 */
export function chunkMarkdown(rawContent: string, maxChars?: number, overlapChars?: number): MarkdownChunk[] {
  const limit = maxChars ?? envInt('KNOWLEDGE_MAX_CHUNK_CHARS', 1500);
  const rawOverlap = overlapChars ?? envInt('KNOWLEDGE_CHUNK_OVERLAP_CHARS', 150);
  const overlap = Math.max(0, Math.min(rawOverlap, Math.floor(limit / 2)));

  const normalized = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const sections: { heading: string | null; lines: string[] }[] = [];
  const stack: { level: number; title: string }[] = [];
  let currentHeading: string | null = null;
  let currentLines: string[] = [];
  let hasAnyHeading = false;
  let fenceChar: string | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const rest = fenceMatch[2].trim();
      if (fenceChar === null) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && rest === '') {
        fenceChar = null;
        fenceLen = 0;
      }
      currentLines.push(line);
      continue;
    }

    if (fenceChar === null) {
      const hm = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (hm) {
        const body = currentLines.join('\n').trim();
        if (body) sections.push({ heading: currentHeading, lines: [body] });
        const level = hm[1].length;
        const title = hm[2].trim();
        while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
        stack.push({ level, title });
        currentHeading = stack.map((s) => s.title).join(' > ');
        currentLines = [];
        hasAnyHeading = true;
        continue;
      }
    }
    currentLines.push(line);
  }
  const tailBody = currentLines.join('\n').trim();
  if (tailBody) sections.push({ heading: currentHeading, lines: [tailBody] });

  const chunks: MarkdownChunk[] = [];
  for (const sec of sections) {
    const heading = sec.heading === null ? (hasAnyHeading ? '(Pendahuluan)' : '') : sec.heading;
    const text = sec.lines.join('\n').trim();
    if (!text) continue;
    for (const piece of splitLongText(text, limit, overlap)) {
      chunks.push({ heading, content: piece });
    }
  }
  return chunks;
}

// ---------- Embedding & Hybrid Search ----------

async function computeEmbeddings(
  emb: KnowledgeEmbeddingConfig,
  texts: string[],
  getCred: GetCredential,
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const rawBase =
    emb.provider === 'openai'
      ? (emb.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1')
      : emb.provider === 'ollama'
        ? (emb.baseUrl ?? process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1')
        : emb.baseUrl!;
  const endpoint = `${rawBase.replace(/\/+$/, '')}/embeddings`;
  await assertSafeUrl(endpoint);

  const headers = new Headers({ 'content-type': 'application/json' });
  const sensitiveHeaders: string[] = [];
  if (emb.credential) {
    const secret = getCred(emb.credential);
    headers.set('authorization', `Bearer ${secret}`);
    sensitiveHeaders.push('authorization');
  }

  const ms = envInt('LLM_TIMEOUT_MS', 120_000);
  const maxBytes = envInt('MAX_RESPONSE_BYTES', 5 * 1024 * 1024);
  const signal = AbortSignal.timeout(ms);
  const timedOut = () => new Error(`embedding melewati batas waktu ${ms} ms`);
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(timedOut()), { once: true }));

  let text: string;
  let status: number;
  try {
    const res = await Promise.race([
      safeFetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: emb.model, input: texts }),
        signal,
        sensitiveHeaders,
      }),
      aborted,
    ]);
    status = res.status;
    text = await readLimitedText(res.body, maxBytes, 'respons embedding', res.headers.get('content-length'));
  } catch (e) {
    throw signal.aborted ? timedOut() : e;
  }

  if (status >= 400) {
    throw new Error(`embedding HTTP ${status}: ${text.slice(0, 200)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('respons embedding bukan JSON valid');
  }

  const data = (parsed as { data?: unknown })?.data;
  if (!Array.isArray(data) || data.length !== texts.length) {
    throw new Error('respons embedding tidak memiliki jumlah vektor yang sesuai');
  }

  const sorted = [...data].sort(
    (a, b) => Number((a as { index?: number }).index ?? 0) - Number((b as { index?: number }).index ?? 0),
  );
  return sorted.map((entry) => {
    const vec = (entry as { embedding?: unknown }).embedding;
    if (!Array.isArray(vec) || vec.length === 0 || vec.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
      throw new Error('vektor embedding tidak valid');
    }
    return vec as number[];
  });
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return -1;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function tokenizeQuery(query: string): string[] {
  const seen = new Set<string>();
  for (const m of query.matchAll(/[\p{L}\p{N}]+/gu)) {
    const tok = m[0].toLowerCase();
    if (tok) seen.add(tok);
  }
  return [...seen];
}

// ---------- Store Knowledge ----------

export function createKnowledgeStore(opts: {
  knowledgeDir: string;
  dbPath: string;
  getSharedCredential: GetCredential;
}) {
  fs.mkdirSync(opts.knowledgeDir, { recursive: true });
  if (opts.dbPath !== ':memory:') fs.mkdirSync(path.dirname(opts.dbPath), { recursive: true });

  const db = new DatabaseSync(opts.dbPath);
  if (opts.dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_collections (
      id TEXT PRIMARY KEY,
      embedding_signature TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS knowledge_docs (
      collection_id TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      chunk_count INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (collection_id, doc_id)
    );
    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      heading TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      embedding_json TEXT,
      UNIQUE (collection_id, doc_id, chunk_index)
    );
    CREATE INDEX IF NOT EXISTS knowledge_chunks_col ON knowledge_chunks (collection_id, doc_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
      heading,
      content,
      content='knowledge_chunks',
      content_rowid='id',
      tokenize='unicode61'
    );
    CREATE TRIGGER IF NOT EXISTS knowledge_chunks_ai AFTER INSERT ON knowledge_chunks BEGIN
      INSERT INTO knowledge_chunks_fts(rowid, heading, content) VALUES (new.id, new.heading, new.content);
    END;
    CREATE TRIGGER IF NOT EXISTS knowledge_chunks_ad AFTER DELETE ON knowledge_chunks BEGIN
      INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts, rowid, heading, content) VALUES ('delete', old.id, old.heading, old.content);
    END;
    CREATE TRIGGER IF NOT EXISTS knowledge_chunks_au AFTER UPDATE ON knowledge_chunks BEGIN
      INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts, rowid, heading, content) VALUES ('delete', old.id, old.heading, old.content);
      INSERT INTO knowledge_chunks_fts(rowid, heading, content) VALUES (new.id, new.heading, new.content);
    END;
  `);

  const colDir = (id: string) => path.join(opts.knowledgeDir, validateCollectionId(id));
  const metaPath = (id: string) => path.join(colDir(id), '_meta.json');
  const docPath = (colId: string, docId: string) => path.join(colDir(colId), `${validateDocId(docId)}.md`);

  const readMetaOptional = (colId: string): CollectionMeta | null => {
    const p = metaPath(colId);
    if (!fs.existsSync(p)) return null;
    try {
      return parseCollectionMeta(JSON.parse(fs.readFileSync(p, 'utf8')));
    } catch {
      return null;
    }
  };

  const requireMeta = (colId: string): CollectionMeta => {
    validateCollectionId(colId);
    const p = metaPath(colId);
    if (!fs.existsSync(p)) throw new KnowledgeNotFoundError(`koleksi "${colId}" tidak ditemukan`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      throw new KnowledgeValidationError(`metadata koleksi "${colId}" rusak: ${(e as Error).message}`);
    }
    return parseCollectionMeta(parsed);
  };

  const stmtUpsertCol = db.prepare(
    'INSERT OR REPLACE INTO knowledge_collections (id, embedding_signature, updated_at) VALUES (?, ?, ?)',
  );
  const stmtGetCol = db.prepare('SELECT embedding_signature FROM knowledge_collections WHERE id = ?');
  const stmtDelCol = db.prepare('DELETE FROM knowledge_collections WHERE id = ?');
  const stmtDelColDocs = db.prepare('DELETE FROM knowledge_docs WHERE collection_id = ?');
  const stmtDelColChunks = db.prepare('DELETE FROM knowledge_chunks WHERE collection_id = ?');

  const stmtGetDoc = db.prepare('SELECT content_hash, chunk_count, updated_at FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?');
  const stmtListDocs = db.prepare('SELECT doc_id, chunk_count, updated_at FROM knowledge_docs WHERE collection_id = ? ORDER BY doc_id');
  const stmtUpsertDoc = db.prepare(
    'INSERT OR REPLACE INTO knowledge_docs (collection_id, doc_id, content_hash, chunk_count, updated_at) VALUES (?, ?, ?, ?, ?)',
  );
  const stmtDelDoc = db.prepare('DELETE FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?');
  const stmtDelDocChunks = db.prepare('DELETE FROM knowledge_chunks WHERE collection_id = ? AND doc_id = ?');
  const stmtInsertChunk = db.prepare(
    'INSERT INTO knowledge_chunks (collection_id, doc_id, chunk_index, heading, content, embedding_json) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const stmtCountStats = db.prepare(
    'SELECT (SELECT COUNT(*) FROM knowledge_docs WHERE collection_id = ?) AS docs, (SELECT COUNT(*) FROM knowledge_chunks WHERE collection_id = ?) AS chunks',
  );
  const stmtFtsSearch = db.prepare(`
    SELECT c.id, c.doc_id, c.heading, c.content
    FROM knowledge_chunks_fts f
    JOIN knowledge_chunks c ON c.id = f.rowid
    WHERE knowledge_chunks_fts MATCH ? AND c.collection_id = ?
    ORDER BY bm25(knowledge_chunks_fts)
    LIMIT ?
  `);
  const stmtAllEmbeddings = db.prepare(
    'SELECT id, doc_id, heading, content, embedding_json FROM knowledge_chunks WHERE collection_id = ? AND embedding_json IS NOT NULL',
  );

  function saveDocChunks(colId: string, docId: string, contentHash: string, chunks: MarkdownChunk[], vectors: number[][] | null): number {
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      stmtDelDocChunks.run(colId, docId);
      for (let i = 0; i < chunks.length; i++) {
        const vecJson = vectors ? JSON.stringify(vectors[i]) : null;
        stmtInsertChunk.run(colId, docId, i, chunks[i].heading, chunks[i].content, vecJson);
      }
      stmtUpsertDoc.run(colId, docId, contentHash, chunks.length, now);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return chunks.length;
  }

  async function indexDocument(
    colId: string,
    docId: string,
    content: string,
    meta: CollectionMeta,
    getCred: GetCredential,
  ): Promise<number> {
    const chunks = chunkMarkdown(content);
    const vectors = meta.embedding ? await computeEmbeddings(meta.embedding, chunks.map((c) => c.content), getCred) : null;
    return saveDocChunks(colId, docId, sha256Hex(content), chunks, vectors);
  }

  async function syncCollection(colId: string, getCred: GetCredential = opts.getSharedCredential): Promise<void> {
    if (!ID.test(colId)) return;
    const meta = readMetaOptional(colId);
    if (!meta) {
      db.exec('BEGIN');
      try {
        stmtDelColChunks.run(colId);
        stmtDelColDocs.run(colId);
        stmtDelCol.run(colId);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return;
    }

    const sig = embeddingSignature(meta.embedding);
    const existingCol = stmtGetCol.get(colId) as { embedding_signature: string } | undefined;
    const signatureChanged = !existingCol || existingCol.embedding_signature !== sig;

    const dir = colDir(colId);
    const diskDocs = new Set<string>();
    const entries = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
      const dId = ent.name.slice(0, -3);
      if (!ID.test(dId) || dId === '_meta') continue;
      diskDocs.add(dId);
      const raw = fs.readFileSync(path.join(dir, ent.name), 'utf8');
      const hash = sha256Hex(raw);
      const existingDoc = stmtGetDoc.get(colId, dId) as { content_hash: string } | undefined;
      if (signatureChanged || !existingDoc || existingDoc.content_hash !== hash) {
        await indexDocument(colId, dId, raw, meta, getCred);
      }
    }

    // Hapus dokumen yang sudah tidak ada di disk.
    const dbDocs = stmtListDocs.all(colId) as { doc_id: string }[];
    for (const row of dbDocs) {
      if (!diskDocs.has(row.doc_id)) {
        db.exec('BEGIN');
        try {
          stmtDelDocChunks.run(colId, row.doc_id);
          stmtDelDoc.run(colId, row.doc_id);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      }
    }

    stmtUpsertCol.run(colId, sig, new Date().toISOString());
  }

  async function syncAll(getCred: GetCredential = opts.getSharedCredential): Promise<void> {
    if (!fs.existsSync(opts.knowledgeDir)) return;
    const diskCols = new Set<string>();
    for (const ent of fs.readdirSync(opts.knowledgeDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || !ID.test(ent.name)) continue;
      if (fs.existsSync(metaPath(ent.name))) {
        diskCols.add(ent.name);
        await syncCollection(ent.name, getCred);
      }
    }
    const dbCols = db.prepare('SELECT id FROM knowledge_collections').all() as { id: string }[];
    for (const row of dbCols) {
      if (!diskCols.has(row.id)) await syncCollection(row.id, getCred);
    }
  }

  let watcher: fs.FSWatcher | undefined;
  let watchTimer: NodeJS.Timeout | undefined;
  let syncing = false;
  let syncAgain = false;

  const scheduleSync = () => {
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      if (syncing) {
        syncAgain = true;
        return;
      }
      syncing = true;
      void syncAll()
        .catch((err) => console.error(`knowledge sync gagal: ${err instanceof Error ? err.message : err}`))
        .finally(() => {
          syncing = false;
          if (syncAgain) {
            syncAgain = false;
            scheduleSync();
          }
        });
    }, 300);
    watchTimer.unref();
  };

  return {
    syncAll,
    syncCollection,

    startWatch() {
      if (watcher) return;
      try {
        watcher = fs.watch(opts.knowledgeDir, { recursive: true }, () => scheduleSync());
      } catch {
        // Fallback non-rekursif bila OS tidak mendukung recursive watch.
        watcher = fs.watch(opts.knowledgeDir, () => scheduleSync());
      }
    },

    stopWatch() {
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = undefined;
      watcher?.close();
      watcher = undefined;
    },

    listCollections(): KnowledgeCollectionSummary[] {
      if (!fs.existsSync(opts.knowledgeDir)) return [];
      const out: KnowledgeCollectionSummary[] = [];
      for (const ent of fs.readdirSync(opts.knowledgeDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!ent.isDirectory() || !ID.test(ent.name)) continue;
        const meta = readMetaOptional(ent.name);
        if (!meta) continue;
        const stats = stmtCountStats.get(ent.name, ent.name) as { docs: number; chunks: number };
        out.push({
          id: ent.name,
          name: meta.name,
          ...(meta.description !== undefined && { description: meta.description }),
          docCount: Number(stats.docs),
          chunkCount: Number(stats.chunks),
          hasEmbedding: Boolean(meta.embedding),
          ...(meta.embedding && { embedding: meta.embedding }),
        });
      }
      return out;
    },

    async putCollection(collectionId: string, rawMeta: unknown, getCred: GetCredential = opts.getSharedCredential): Promise<KnowledgeCollectionSummary> {
      const id = validateCollectionId(collectionId);
      const meta = parseCollectionMeta(rawMeta);
      writeAtomic(metaPath(id), JSON.stringify(meta, null, 2) + '\n');
      await syncCollection(id, getCred);
      const stats = stmtCountStats.get(id, id) as { docs: number; chunks: number };
      return {
        id,
        name: meta.name,
        ...(meta.description !== undefined && { description: meta.description }),
        docCount: Number(stats.docs),
        chunkCount: Number(stats.chunks),
        hasEmbedding: Boolean(meta.embedding),
        ...(meta.embedding && { embedding: meta.embedding }),
      };
    },

    deleteCollection(collectionId: string): boolean {
      const id = validateCollectionId(collectionId);
      const dir = colDir(id);
      const existed = fs.existsSync(dir) || Boolean(stmtGetCol.get(id));
      if (!existed) return false;
      fs.rmSync(dir, { recursive: true, force: true });
      db.exec('BEGIN');
      try {
        stmtDelColChunks.run(id);
        stmtDelColDocs.run(id);
        stmtDelCol.run(id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return true;
    },

    listDocs(collectionId: string): KnowledgeDocSummary[] {
      const id = validateCollectionId(collectionId);
      requireMeta(id);
      const rows = stmtListDocs.all(id) as { doc_id: string; chunk_count: number; updated_at: string }[];
      return rows.map((r) => ({ docId: r.doc_id, chunkCount: Number(r.chunk_count), updatedAt: r.updated_at }));
    },

    getDoc(collectionId: string, docId: string): KnowledgeDocDetail {
      const colId = validateCollectionId(collectionId);
      const dId = validateDocId(docId);
      requireMeta(colId);
      const file = docPath(colId, dId);
      if (!fs.existsSync(file)) throw new KnowledgeNotFoundError(`dokumen "${dId}" di koleksi "${colId}" tidak ditemukan`);
      const content = fs.readFileSync(file, 'utf8');
      const row = stmtGetDoc.get(colId, dId) as { chunk_count: number; updated_at: string } | undefined;
      return {
        collectionId: colId,
        docId: dId,
        content,
        chunkCount: row ? Number(row.chunk_count) : chunkMarkdown(content).length,
        updatedAt: row ? row.updated_at : new Date().toISOString(),
      };
    },

    async putDoc(
      collectionId: string,
      docId: string,
      content: string,
      getCred: GetCredential = opts.getSharedCredential,
    ): Promise<{ collection: string; docId: string; chunkCount: number; indexed: true }> {
      const colId = validateCollectionId(collectionId);
      const dId = validateDocId(docId);
      const meta = requireMeta(colId);
      const sig = embeddingSignature(meta.embedding);
      if (!stmtGetCol.get(colId)) stmtUpsertCol.run(colId, sig, new Date().toISOString());
      writeAtomic(docPath(colId, dId), content);
      const chunkCount = await indexDocument(colId, dId, content, meta, getCred);
      return { collection: colId, docId: dId, chunkCount, indexed: true };
    },

    deleteDoc(collectionId: string, docId: string): { collection: string; docId: string; deleted: boolean } {
      const colId = validateCollectionId(collectionId);
      const dId = validateDocId(docId);
      requireMeta(colId);
      const file = docPath(colId, dId);
      const existed = fs.existsSync(file) || Boolean(stmtGetDoc.get(colId, dId));
      if (fs.existsSync(file)) fs.unlinkSync(file);
      db.exec('BEGIN');
      try {
        stmtDelDocChunks.run(colId, dId);
        stmtDelDoc.run(colId, dId);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return { collection: colId, docId: dId, deleted: existed };
    },

    async search(
      collectionId: string,
      query: string,
      topK = 5,
      getCred: GetCredential = opts.getSharedCredential,
    ): Promise<KnowledgeSearchResult> {
      const colId = validateCollectionId(collectionId);
      const meta = requireMeta(colId);
      const cleanQuery = query.trim();
      if (!cleanQuery) throw new KnowledgeValidationError('query pencarian tidak boleh kosong');
      if (!Number.isInteger(topK) || topK < 1 || topK > 20) {
        throw new KnowledgeValidationError('topK harus bilangan bulat 1..20');
      }

      const kCand = Math.max(topK * 4, 20);
      const tokens = tokenizeQuery(cleanQuery);
      type Row = { id: number; doc_id: string; heading: string; content: string };
      let ftsRows: Row[] = [];
      if (tokens.length > 0) {
        const andExpr = tokens.map((t) => `"${t}"`).join(' ');
        ftsRows = stmtFtsSearch.all(andExpr, colId, kCand) as Row[];
        if (ftsRows.length === 0 && tokens.length > 1) {
          const orExpr = tokens.map((t) => `"${t}"`).join(' OR ');
          ftsRows = stmtFtsSearch.all(orExpr, colId, kCand) as Row[];
        }
      }

      const RRF_K = 60;
      let chosen: { docId: string; heading: string; content: string; score: number }[];

      if (meta.embedding) {
        const [queryVec] = await computeEmbeddings(meta.embedding, [cleanQuery], getCred);
        const allRows = stmtAllEmbeddings.all(colId) as (Row & { embedding_json: string })[];
        const vecRanked = allRows
          .map((r) => ({
            row: r,
            sim: cosineSimilarity(queryVec, JSON.parse(r.embedding_json) as number[]),
          }))
          .sort((a, b) => b.sim - a.sim || a.row.id - b.row.id)
          .slice(0, kCand);

        const byId = new Map<number, { row: Row; score: number }>();
        ftsRows.forEach((row, idx) => {
          byId.set(row.id, { row, score: 1 / (RRF_K + idx + 1) });
        });
        vecRanked.forEach(({ row }, idx) => {
          const prev = byId.get(row.id);
          const add = 1 / (RRF_K + idx + 1);
          if (prev) prev.score += add;
          else byId.set(row.id, { row, score: add });
        });

        chosen = [...byId.values()]
          .sort((a, b) => b.score - a.score || a.row.id - b.row.id)
          .slice(0, topK)
          .map(({ row, score }) => ({
            docId: row.doc_id,
            heading: row.heading,
            content: row.content,
            score: Number(score.toFixed(6)),
          }));
      } else {
        chosen = ftsRows.slice(0, topK).map((row, idx) => ({
          docId: row.doc_id,
          heading: row.heading,
          content: row.content,
          score: Number((1 / (RRF_K + idx + 1)).toFixed(6)),
        }));
      }

      const context = chosen
        .map((c) => (c.heading ? `### [${c.docId}] ${c.heading}\n${c.content}` : `### [${c.docId}]\n${c.content}`))
        .join('\n\n---\n\n');

      return { context, chunks: chosen };
    },

    close() {
      this.stopWatch();
      db.close();
    },
  };
}

export type KnowledgeStore = ReturnType<typeof createKnowledgeStore>;
