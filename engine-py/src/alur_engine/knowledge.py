"""Penyimpanan Knowledge Markdown, chunking deterministik, SQLite FTS5, & Hybrid Search RRF."""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import shutil
import sqlite3
import sys
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic import ValidationError as PydanticValidationError
from watchfiles import awatch

from alur_engine.net import assert_safe_url, env_int, safe_request
from alur_engine.schema import UrlStr
from alur_engine.store import ID_RE

GetCredential = Callable[[str], str]

_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})(.*)$")
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)


class KnowledgeNotFoundError(Exception):
    pass


class KnowledgeValidationError(Exception):
    pass


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class _StrictKnowledgeModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, populate_by_name=True)


class EmbeddingConfigModel(_StrictKnowledgeModel):
    provider: Literal["openai", "ollama", "custom-url"]
    model: str = Field(min_length=1)
    baseUrl: UrlStr | None = None
    credential: str | None = Field(default=None, min_length=1)


class CollectionMetaModel(_StrictKnowledgeModel):
    name: str = Field(min_length=1)
    description: str | None = None
    embedding: EmbeddingConfigModel | None = None


def validate_collection_id(collection_id: str) -> str:
    if not ID_RE.match(collection_id):
        raise KnowledgeValidationError(f'id koleksi tidak valid: "{collection_id}"')
    return collection_id


def validate_doc_id(doc_id: str) -> str:
    if not ID_RE.match(doc_id) or doc_id == "_meta":
        raise KnowledgeValidationError(f'id dokumen tidak valid: "{doc_id}"')
    return doc_id


def parse_collection_meta(raw: Any) -> dict[str, Any]:
    try:
        parsed = CollectionMetaModel.model_validate(raw)
    except PydanticValidationError as exc:
        err = exc.errors()[0]
        loc = ".".join(str(p) for p in err.get("loc", ())) or "(root)"
        raise KnowledgeValidationError(f"{loc}: {err.get('msg', 'tidak valid')}") from exc

    name = parsed.name.strip()
    if not name:
        raise KnowledgeValidationError("name: nama koleksi wajib diisi")

    out: dict[str, Any] = {"name": name}
    if parsed.description is not None:
        out["description"] = parsed.description
    if parsed.embedding is not None:
        emb_model = parsed.embedding.model.strip()
        if not emb_model:
            raise KnowledgeValidationError("embedding.model: model embedding wajib diisi")
        if parsed.embedding.provider == "custom-url" and not parsed.embedding.baseUrl:
            raise KnowledgeValidationError('provider embedding "custom-url" butuh baseUrl')
        if parsed.embedding.provider == "openai" and not (parsed.embedding.credential or "").strip():
            raise KnowledgeValidationError('provider embedding "openai" butuh credential')
        emb_dict: dict[str, Any] = {"provider": parsed.embedding.provider, "model": emb_model}
        if parsed.embedding.baseUrl is not None:
            emb_dict["baseUrl"] = parsed.embedding.baseUrl
        if parsed.embedding.credential is not None:
            emb_dict["credential"] = parsed.embedding.credential.strip()
        out["embedding"] = emb_dict
    return out


def _embedding_signature(emb: dict[str, Any] | None) -> str:
    if not emb:
        return ""
    return f'{emb["provider"]}|{emb["model"]}|{emb.get("baseUrl") or ""}'


def _sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _write_atomic(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f".{target.name}.{os.getpid()}.{uuid.uuid4()}.tmp"
    tmp.write_text(content, encoding="utf-8")
    os.replace(tmp, target)


# ---------- Chunking Markdown Deterministik ----------


def _split_long_text(text: str, limit: int, overlap: int) -> list[str]:
    if len(text) <= limit:
        return [text]
    pieces: list[str] = []
    paras = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
    cur = ""

    def push_piece(p: str) -> None:
        trimmed = p.strip()
        if trimmed:
            pieces.append(trimmed)

    for para in paras:
        if len(para) > limit:
            if cur:
                push_piece(cur)
                cur = ""
            lines = para.split("\n")
            buf = ""
            for line in lines:
                if len(line) > limit:
                    if buf:
                        push_piece(buf)
                        buf = ""
                    start = 0
                    while start < len(line):
                        end = min(start + limit, len(line))
                        push_piece(line[start:end])
                        if end >= len(line):
                            break
                        start = max(start + 1, end - overlap)
                elif not buf:
                    buf = line
                elif len(buf) + 1 + len(line) <= limit:
                    buf = f"{buf}\n{line}"
                else:
                    push_piece(buf)
                    tail = buf[-overlap:].lstrip() if overlap > 0 else ""
                    buf = f"{tail}\n{line}" if tail and len(tail) + 1 + len(line) <= limit else line
            if buf:
                push_piece(buf)
            continue

        if not cur:
            cur = para
        elif len(cur) + 2 + len(para) <= limit:
            cur = f"{cur}\n\n{para}"
        else:
            push_piece(cur)
            tail = cur[-overlap:].lstrip() if overlap > 0 else ""
            cur = f"{tail}\n\n{para}" if tail and len(tail) + 2 + len(para) <= limit else para

    if cur:
        push_piece(cur)
    return pieces


def chunk_markdown(raw_content: str, max_chars: int | None = None, overlap_chars: int | None = None) -> list[dict[str, str]]:
    """
    Pecah dokumen Markdown berdasarkan hierarki heading (mengabaikan heading di dalam blok kode fenced)
    serta memotong section panjang per paragraf dengan overlap deterministik.
    """
    limit = max_chars if max_chars is not None else env_int("KNOWLEDGE_MAX_CHUNK_CHARS", 1500)
    raw_overlap = overlap_chars if overlap_chars is not None else env_int("KNOWLEDGE_CHUNK_OVERLAP_CHARS", 150)
    overlap = max(0, min(raw_overlap, limit // 2))

    normalized = raw_content.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return []

    lines = normalized.split("\n")
    sections: list[tuple[str | None, list[str]]] = []
    stack: list[tuple[int, str]] = []
    current_heading: str | None = None
    current_lines: list[str] = []
    has_any_heading = False
    fence_char: str | None = None
    fence_len = 0

    for line in lines:
        fence_match = _FENCE_RE.match(line)
        if fence_match:
            marker = fence_match.group(1)
            rest = fence_match.group(2).strip()
            if fence_char is None:
                fence_char = marker[0]
                fence_len = len(marker)
            elif marker[0] == fence_char and len(marker) >= fence_len and rest == "":
                fence_char = None
                fence_len = 0
            current_lines.append(line)
            continue

        if fence_char is None:
            hm = _HEADING_RE.match(line)
            if hm:
                body = "\n".join(current_lines).strip()
                if body:
                    sections.append((current_heading, [body]))
                level = len(hm.group(1))
                title = hm.group(2).strip()
                while stack and stack[-1][0] >= level:
                    stack.pop()
                stack.append((level, title))
                current_heading = " > ".join(t for _, t in stack)
                current_lines = []
                has_any_heading = True
                continue

        current_lines.append(line)

    tail_body = "\n".join(current_lines).strip()
    if tail_body:
        sections.append((current_heading, [tail_body]))

    chunks: list[dict[str, str]] = []
    for sec_heading, sec_lines in sections:
        heading = "(Pendahuluan)" if sec_heading is None and has_any_heading else (sec_heading or "")
        text = "\n".join(sec_lines).strip()
        if not text:
            continue
        for piece in _split_long_text(text, limit, overlap):
            chunks.append({"heading": heading, "content": piece})
    return chunks


# ---------- Embedding & Hybrid Search ----------


async def compute_embeddings(
    emb: dict[str, Any], texts: list[str], get_cred: GetCredential
) -> list[list[float]]:
    if not texts:
        return []
    prov = emb["provider"]
    if prov == "openai":
        raw_base = emb.get("baseUrl") or os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
    elif prov == "ollama":
        raw_base = emb.get("baseUrl") or os.environ.get("OLLAMA_BASE_URL") or "http://localhost:11434/v1"
    else:
        raw_base = str(emb["baseUrl"])
    endpoint = f"{raw_base.rstrip('/')}/embeddings"
    await assert_safe_url(endpoint)

    headers: dict[str, str] = {"content-type": "application/json"}
    sensitive: list[str] = []
    if emb.get("credential"):
        secret = get_cred(emb["credential"])
        headers["authorization"] = f"Bearer {secret}"
        sensitive.append("authorization")

    ms = env_int("LLM_TIMEOUT_MS", 120_000)
    max_bytes = env_int("MAX_RESPONSE_BYTES", 5 * 1024 * 1024)
    try:
        status, _res_headers, text = await asyncio.wait_for(
            safe_request(
                "POST",
                endpoint,
                headers=headers,
                content=json.dumps({"model": emb["model"], "input": texts}, ensure_ascii=False).encode("utf-8"),
                timeout=ms / 1000.0,
                sensitive_headers=sensitive,
                max_response_bytes=max_bytes,
            ),
            timeout=ms / 1000.0,
        )
    except TimeoutError as exc:
        raise TimeoutError(f"embedding melewati batas waktu {ms} ms") from exc

    if status >= 400:
        raise RuntimeError(f"embedding HTTP {status}: {text[:200]}")

    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise RuntimeError("respons embedding bukan JSON valid") from exc

    data = parsed.get("data") if isinstance(parsed, dict) else None
    if not isinstance(data, list) or len(data) != len(texts):
        raise RuntimeError("respons embedding tidak memiliki jumlah vektor yang sesuai")

    sorted_data = sorted(data, key=lambda d: int(d.get("index", 0)) if isinstance(d, dict) else 0)
    vectors: list[list[float]] = []
    for entry in sorted_data:
        vec = entry.get("embedding") if isinstance(entry, dict) else None
        if (
            not isinstance(vec, list)
            or len(vec) == 0
            or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)) for v in vec)
        ):
            raise RuntimeError("vektor embedding tidak valid")
        vectors.append([float(v) for v in vec])
    return vectors


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if len(a) != len(b) or not a:
        return -1.0
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = sum(x * x for x in a)
    nb = sum(y * y for y in b)
    denom = math.sqrt(na) * math.sqrt(nb)
    return dot / denom if denom > 0 else 0.0


def _tokenize_query(query: str) -> list[str]:
    seen: list[str] = []
    seen_set: set[str] = set()
    for tok in _TOKEN_RE.findall(query):
        low = tok.lower()
        if low and low not in seen_set:
            seen_set.add(low)
            seen.append(low)
    return seen


# ---------- Knowledge Store ----------


class KnowledgeStore:
    """Penyimpanan Markdown + indeks SQLite FTS5 & Embedding opsional per koleksi."""

    def __init__(
        self,
        knowledge_dir: str | Path,
        db_path: str | Path,
        get_shared_credential: GetCredential,
    ) -> None:
        self.knowledge_dir = Path(knowledge_dir)
        self.db_path = str(db_path)
        self._get_shared_credential = get_shared_credential
        self.knowledge_dir.mkdir(parents=True, exist_ok=True)
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)

        self._db = sqlite3.connect(self.db_path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        if self.db_path != ":memory:":
            self._db.execute("PRAGMA journal_mode = WAL")
        self._db.execute("PRAGMA busy_timeout = 5000")
        self._db.executescript(
            """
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
            """
        )
        self._db.commit()
        self._watch_task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None

    def _col_dir(self, col_id: str) -> Path:
        return self.knowledge_dir / validate_collection_id(col_id)

    def _meta_path(self, col_id: str) -> Path:
        return self._col_dir(col_id) / "_meta.json"

    def _doc_path(self, col_id: str, doc_id: str) -> Path:
        return self._col_dir(col_id) / f"{validate_doc_id(doc_id)}.md"

    def _read_meta_optional(self, col_id: str) -> dict[str, Any] | None:
        mp = self._meta_path(col_id)
        if not mp.is_file():
            return None
        try:
            return parse_collection_meta(json.loads(mp.read_text(encoding="utf-8")))
        except Exception:
            return None

    def _require_meta(self, col_id: str) -> dict[str, Any]:
        validate_collection_id(col_id)
        mp = self._meta_path(col_id)
        if not mp.is_file():
            raise KnowledgeNotFoundError(f'koleksi "{col_id}" tidak ditemukan')
        try:
            raw = json.loads(mp.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise KnowledgeValidationError(f'metadata koleksi "{col_id}" rusak: {exc}') from exc
        return parse_collection_meta(raw)

    def _save_doc_chunks(
        self,
        col_id: str,
        doc_id: str,
        content_hash: str,
        chunks: list[dict[str, str]],
        vectors: list[list[float]] | None,
    ) -> int:
        now = _now_iso()
        with self._db:
            self._db.execute("DELETE FROM knowledge_chunks WHERE collection_id = ? AND doc_id = ?", (col_id, doc_id))
            for idx, chunk in enumerate(chunks):
                vec_json = json.dumps(vectors[idx]) if vectors is not None else None
                self._db.execute(
                    """
                    INSERT INTO knowledge_chunks (collection_id, doc_id, chunk_index, heading, content, embedding_json)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (col_id, doc_id, idx, chunk["heading"], chunk["content"], vec_json),
                )
            self._db.execute(
                """
                INSERT OR REPLACE INTO knowledge_docs (collection_id, doc_id, content_hash, chunk_count, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (col_id, doc_id, content_hash, len(chunks), now),
            )
        return len(chunks)

    async def _index_document(
        self,
        col_id: str,
        doc_id: str,
        content: str,
        meta: dict[str, Any],
        get_cred: GetCredential,
    ) -> int:
        chunks = chunk_markdown(content)
        emb = meta.get("embedding")
        vectors = await compute_embeddings(emb, [c["content"] for c in chunks], get_cred) if emb else None
        return self._save_doc_chunks(col_id, doc_id, _sha256_hex(content), chunks, vectors)

    async def sync_collection(self, col_id: str, get_cred: GetCredential | None = None) -> None:
        if not ID_RE.match(col_id):
            return
        cred = get_cred or self._get_shared_credential
        meta = self._read_meta_optional(col_id)
        if meta is None:
            with self._db:
                self._db.execute("DELETE FROM knowledge_chunks WHERE collection_id = ?", (col_id,))
                self._db.execute("DELETE FROM knowledge_docs WHERE collection_id = ?", (col_id,))
                self._db.execute("DELETE FROM knowledge_collections WHERE id = ?", (col_id,))
            return

        sig = _embedding_signature(meta.get("embedding"))
        row = self._db.execute("SELECT embedding_signature FROM knowledge_collections WHERE id = ?", (col_id,)).fetchone()
        sig_changed = row is None or str(row["embedding_signature"]) != sig

        cdir = self._col_dir(col_id)
        disk_docs: set[str] = set()
        if cdir.is_dir():
            for entry in sorted(cdir.iterdir(), key=lambda p: p.name):
                if not entry.is_file() or not entry.name.endswith(".md"):
                    continue
                doc_id = entry.name[:-3]
                if not ID_RE.match(doc_id) or doc_id == "_meta":
                    continue
                disk_docs.add(doc_id)
                raw = entry.read_text(encoding="utf-8")
                h = _sha256_hex(raw)
                drow = self._db.execute(
                    "SELECT content_hash FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?",
                    (col_id, doc_id),
                ).fetchone()
                if sig_changed or drow is None or str(drow["content_hash"]) != h:
                    await self._index_document(col_id, doc_id, raw, meta, cred)

        db_docs = self._db.execute("SELECT doc_id FROM knowledge_docs WHERE collection_id = ?", (col_id,)).fetchall()
        for r in db_docs:
            did = str(r["doc_id"])
            if did not in disk_docs:
                with self._db:
                    self._db.execute("DELETE FROM knowledge_chunks WHERE collection_id = ? AND doc_id = ?", (col_id, did))
                    self._db.execute("DELETE FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?", (col_id, did))

        with self._db:
            self._db.execute(
                "INSERT OR REPLACE INTO knowledge_collections (id, embedding_signature, updated_at) VALUES (?, ?, ?)",
                (col_id, sig, _now_iso()),
            )

    async def sync_all(self, get_cred: GetCredential | None = None) -> None:
        if not self.knowledge_dir.is_dir():
            return
        disk_cols: set[str] = set()
        for entry in sorted(self.knowledge_dir.iterdir(), key=lambda p: p.name):
            if entry.is_dir() and ID_RE.match(entry.name) and (entry / "_meta.json").is_file():
                disk_cols.add(entry.name)
                await self.sync_collection(entry.name, get_cred)
        for row in self._db.execute("SELECT id FROM knowledge_collections").fetchall():
            cid = str(row["id"])
            if cid not in disk_cols:
                await self.sync_collection(cid, get_cred)

    def start_watch(self) -> None:
        if self._watch_task is not None:
            return
        self._stop_event = asyncio.Event()
        self._watch_task = asyncio.create_task(self._watch_loop())

    async def _watch_loop(self) -> None:
        assert self._stop_event is not None
        try:
            async for _changes in awatch(
                self.knowledge_dir,
                debounce=300,
                step=50,
                recursive=True,
                stop_event=self._stop_event,
            ):
                try:
                    await self.sync_all()
                except Exception as exc:
                    print(f"knowledge sync gagal: {exc}", file=sys.stderr)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            print(f"knowledge watch error: {exc}", file=sys.stderr)

    def stop_watch(self) -> None:
        if self._stop_event is not None:
            self._stop_event.set()
        if self._watch_task is not None:
            self._watch_task.cancel()
            self._watch_task = None

    def _col_stats(self, col_id: str) -> tuple[int, int]:
        row = self._db.execute(
            """
            SELECT
              (SELECT COUNT(*) FROM knowledge_docs WHERE collection_id = ?) AS docs,
              (SELECT COUNT(*) FROM knowledge_chunks WHERE collection_id = ?) AS chunks
            """,
            (col_id, col_id),
        ).fetchone()
        assert row is not None
        return int(row["docs"]), int(row["chunks"])

    def list_collections(self) -> list[dict[str, Any]]:
        if not self.knowledge_dir.is_dir():
            return []
        out: list[dict[str, Any]] = []
        for entry in sorted(self.knowledge_dir.iterdir(), key=lambda p: p.name):
            if not entry.is_dir() or not ID_RE.match(entry.name):
                continue
            meta = self._read_meta_optional(entry.name)
            if meta is None:
                continue
            docs, chunks = self._col_stats(entry.name)
            item: dict[str, Any] = {
                "id": entry.name,
                "name": meta["name"],
                "docCount": docs,
                "chunkCount": chunks,
                "hasEmbedding": bool(meta.get("embedding")),
            }
            if "description" in meta:
                item["description"] = meta["description"]
            if "embedding" in meta:
                item["embedding"] = meta["embedding"]
            out.append(item)
        return out

    async def put_collection(
        self, col_id: str, raw_meta: Any, get_cred: GetCredential | None = None
    ) -> dict[str, Any]:
        cid = validate_collection_id(col_id)
        meta = parse_collection_meta(raw_meta)
        _write_atomic(self._meta_path(cid), json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
        await self.sync_collection(cid, get_cred)
        docs, chunks = self._col_stats(cid)
        out: dict[str, Any] = {
            "id": cid,
            "name": meta["name"],
            "docCount": docs,
            "chunkCount": chunks,
            "hasEmbedding": bool(meta.get("embedding")),
        }
        if "description" in meta:
            out["description"] = meta["description"]
        if "embedding" in meta:
            out["embedding"] = meta["embedding"]
        return out

    def delete_collection(self, col_id: str) -> bool:
        cid = validate_collection_id(col_id)
        cdir = self._col_dir(cid)
        row = self._db.execute("SELECT 1 FROM knowledge_collections WHERE id = ?", (cid,)).fetchone()
        if not cdir.exists() and row is None:
            return False
        if cdir.exists():
            shutil.rmtree(cdir)
        with self._db:
            self._db.execute("DELETE FROM knowledge_chunks WHERE collection_id = ?", (cid,))
            self._db.execute("DELETE FROM knowledge_docs WHERE collection_id = ?", (cid,))
            self._db.execute("DELETE FROM knowledge_collections WHERE id = ?", (cid,))
        return True

    def list_docs(self, col_id: str) -> list[dict[str, Any]]:
        cid = validate_collection_id(col_id)
        self._require_meta(cid)
        rows = self._db.execute(
            "SELECT doc_id, chunk_count, updated_at FROM knowledge_docs WHERE collection_id = ? ORDER BY doc_id",
            (cid,),
        ).fetchall()
        return [{"docId": r["doc_id"], "chunkCount": int(r["chunk_count"]), "updatedAt": r["updated_at"]} for r in rows]

    def get_doc(self, col_id: str, doc_id: str) -> dict[str, Any]:
        cid = validate_collection_id(col_id)
        did = validate_doc_id(doc_id)
        self._require_meta(cid)
        fp = self._doc_path(cid, did)
        if not fp.is_file():
            raise KnowledgeNotFoundError(f'dokumen "{did}" di koleksi "{cid}" tidak ditemukan')
        content = fp.read_text(encoding="utf-8")
        row = self._db.execute(
            "SELECT chunk_count, updated_at FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?",
            (cid, did),
        ).fetchone()
        return {
            "collectionId": cid,
            "docId": did,
            "content": content,
            "chunkCount": int(row["chunk_count"]) if row is not None else len(chunk_markdown(content)),
            "updatedAt": str(row["updated_at"]) if row is not None else _now_iso(),
        }

    async def put_doc(
        self, col_id: str, doc_id: str, content: str, get_cred: GetCredential | None = None
    ) -> dict[str, Any]:
        cid = validate_collection_id(col_id)
        did = validate_doc_id(doc_id)
        meta = self._require_meta(cid)
        cred = get_cred or self._get_shared_credential
        sig = _embedding_signature(meta.get("embedding"))
        if self._db.execute("SELECT 1 FROM knowledge_collections WHERE id = ?", (cid,)).fetchone() is None:
            with self._db:
                self._db.execute(
                    "INSERT OR REPLACE INTO knowledge_collections (id, embedding_signature, updated_at) VALUES (?, ?, ?)",
                    (cid, sig, _now_iso()),
                )
        _write_atomic(self._doc_path(cid, did), content)
        chunk_count = await self._index_document(cid, did, content, meta, cred)
        return {"collection": cid, "docId": did, "chunkCount": chunk_count, "indexed": True}

    def delete_doc(self, col_id: str, doc_id: str) -> dict[str, Any]:
        cid = validate_collection_id(col_id)
        did = validate_doc_id(doc_id)
        self._require_meta(cid)
        fp = self._doc_path(cid, did)
        row = self._db.execute(
            "SELECT 1 FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?",
            (cid, did),
        ).fetchone()
        existed = fp.is_file() or row is not None
        if fp.is_file():
            fp.unlink()
        with self._db:
            self._db.execute("DELETE FROM knowledge_chunks WHERE collection_id = ? AND doc_id = ?", (cid, did))
            self._db.execute("DELETE FROM knowledge_docs WHERE collection_id = ? AND doc_id = ?", (cid, did))
        return {"collection": cid, "docId": did, "deleted": existed}

    async def search(
        self, col_id: str, query: str, top_k: int = 5, get_cred: GetCredential | None = None
    ) -> dict[str, Any]:
        cid = validate_collection_id(col_id)
        meta = self._require_meta(cid)
        clean_query = query.strip()
        if not clean_query:
            raise KnowledgeValidationError("query pencarian tidak boleh kosong")
        if isinstance(top_k, bool) or not isinstance(top_k, int) or top_k < 1 or top_k > 20:
            raise KnowledgeValidationError("topK harus bilangan bulat 1..20")

        k_cand = max(top_k * 4, 20)
        tokens = _tokenize_query(clean_query)
        fts_rows: list[sqlite3.Row] = []
        if tokens:
            and_expr = " ".join(f'"{t}"' for t in tokens)
            fts_rows = self._db.execute(
                """
                SELECT c.id, c.doc_id, c.heading, c.content
                FROM knowledge_chunks_fts f
                JOIN knowledge_chunks c ON c.id = f.rowid
                WHERE knowledge_chunks_fts MATCH ? AND c.collection_id = ?
                ORDER BY bm25(knowledge_chunks_fts)
                LIMIT ?
                """,
                (and_expr, cid, k_cand),
            ).fetchall()
            if not fts_rows and len(tokens) > 1:
                or_expr = " OR ".join(f'"{t}"' for t in tokens)
                fts_rows = self._db.execute(
                    """
                    SELECT c.id, c.doc_id, c.heading, c.content
                    FROM knowledge_chunks_fts f
                    JOIN knowledge_chunks c ON c.id = f.rowid
                    WHERE knowledge_chunks_fts MATCH ? AND c.collection_id = ?
                    ORDER BY bm25(knowledge_chunks_fts)
                    LIMIT ?
                    """,
                    (or_expr, cid, k_cand),
                ).fetchall()

        rrf_k = 60
        chosen: list[dict[str, Any]] = []
        emb = meta.get("embedding")
        if emb:
            cred = get_cred or self._get_shared_credential
            query_vec = (await compute_embeddings(emb, [clean_query], cred))[0]
            all_rows = self._db.execute(
                """
                SELECT id, doc_id, heading, content, embedding_json
                FROM knowledge_chunks
                WHERE collection_id = ? AND embedding_json IS NOT NULL
                """,
                (cid,),
            ).fetchall()
            vec_scored = sorted(
                ((r, _cosine_similarity(query_vec, json.loads(r["embedding_json"]))) for r in all_rows),
                key=lambda item: (-item[1], int(item[0]["id"])),
            )[:k_cand]

            by_id: dict[int, tuple[sqlite3.Row, float]] = {}
            for idx, r in enumerate(fts_rows):
                by_id[int(r["id"])] = (r, 1.0 / (rrf_k + idx + 1))
            for idx, (r, _sim) in enumerate(vec_scored):
                rid = int(r["id"])
                add = 1.0 / (rrf_k + idx + 1)
                if rid in by_id:
                    prev_row, prev_score = by_id[rid]
                    by_id[rid] = (prev_row, prev_score + add)
                else:
                    by_id[rid] = (r, add)

            ranked = sorted(by_id.values(), key=lambda item: (-item[1], int(item[0]["id"])))[:top_k]
            for r, sc in ranked:
                chosen.append(
                    {
                        "docId": str(r["doc_id"]),
                        "heading": str(r["heading"]),
                        "content": str(r["content"]),
                        "score": round(sc, 6),
                    }
                )
        else:
            for idx, r in enumerate(fts_rows[:top_k]):
                chosen.append(
                    {
                        "docId": str(r["doc_id"]),
                        "heading": str(r["heading"]),
                        "content": str(r["content"]),
                        "score": round(1.0 / (rrf_k + idx + 1), 6),
                    }
                )

        context = "\n\n---\n\n".join(
            f'### [{c["docId"]}] {c["heading"]}\n{c["content"]}' if c["heading"] else f'### [{c["docId"]}]\n{c["content"]}'
            for c in chosen
        )
        return {"context": context, "chunks": chosen}

    def close(self) -> None:
        self.stop_watch()
        self._db.close()
