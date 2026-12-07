import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import { api } from './api.ts';
import type {
  CredentialInfo,
  KnowledgeCollectionSummary,
  KnowledgeDocSummary,
  KnowledgeEmbeddingConfig,
  KnowledgeSearchResult,
} from './catalog.ts';

type Props = {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
};

const ID_RE = /^[\w-]+$/;

export function KnowledgeDialog({ open, onClose, onChanged }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const credListId = useId();

  const [collections, setCollections] = useState<KnowledgeCollectionSummary[]>([]);
  const [sharedCreds, setSharedCreds] = useState<CredentialInfo[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'docs' | 'search'>('docs');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Form Koleksi
  const [colId, setColId] = useState('');
  const [colName, setColName] = useState('');
  const [colDesc, setColDesc] = useState('');
  const [useEmb, setUseEmb] = useState(false);
  const [embProvider, setEmbProvider] = useState<'openai' | 'ollama' | 'custom-url'>('openai');
  const [embModel, setEmbModel] = useState('text-embedding-3-small');
  const [embBaseUrl, setEmbBaseUrl] = useState('');
  const [embCred, setEmbCred] = useState('OPENAI_API_KEY');

  // Dokumen
  const [docs, setDocs] = useState<KnowledgeDocSummary[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [docIdInput, setDocIdInput] = useState('');
  const [docContent, setDocContent] = useState('');

  // Search Playground
  const [searchQuery, setSearchQuery] = useState('');
  const [searchTopK, setSearchTopK] = useState(5);
  const [searchRes, setSearchRes] = useState<KnowledgeSearchResult | null>(null);

  const loadCollectionForm = useCallback((c: KnowledgeCollectionSummary | null) => {
    if (!c) {
      setSelectedId(null);
      setColId('');
      setColName('');
      setColDesc('');
      setUseEmb(false);
      setEmbProvider('openai');
      setEmbModel('text-embedding-3-small');
      setEmbBaseUrl('');
      setEmbCred('OPENAI_API_KEY');
      setDocs([]);
      setSelectedDocId(null);
      setDocIdInput('');
      setDocContent('');
      setSearchRes(null);
      return;
    }
    setSelectedId(c.id);
    setColId(c.id);
    setColName(c.name);
    setColDesc(c.description ?? '');
    setUseEmb(Boolean(c.embedding));
    setEmbProvider(c.embedding?.provider ?? 'openai');
    setEmbModel(c.embedding?.model ?? 'text-embedding-3-small');
    setEmbBaseUrl(c.embedding?.baseUrl ?? '');
    setEmbCred(c.embedding?.credential ?? '');
    setSearchRes(null);
  }, []);

  const refreshAll = useCallback(
    async (keepId?: string | null) => {
      const [colRes, credRes] = await Promise.all([api.listKnowledge(), api.listSharedCredentials()]);
      if (colRes.status === 200 && Array.isArray(colRes.data)) {
        setCollections(colRes.data);
        const targetId = keepId !== undefined ? keepId : selectedId;
        const found = targetId ? colRes.data.find((x) => x.id === targetId) ?? null : colRes.data[0] ?? null;
        loadCollectionForm(found);
      }
      if (credRes.status === 200 && Array.isArray(credRes.data?.credentials)) {
        setSharedCreds(credRes.data.credentials);
      }
    },
    [loadCollectionForm, selectedId],
  );

  const refreshDocs = useCallback(async (cid: string) => {
    const r = await api.listKnowledgeDocs(cid);
    if (r.status === 200 && Array.isArray(r.data)) {
      setDocs(r.data);
    } else {
      setDocs([]);
    }
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      void refreshAll(selectedId);
    }
    if (!open && dialog.open) dialog.close();
  }, [open, refreshAll, selectedId]);

  useEffect(() => {
    if (open && selectedId) void refreshDocs(selectedId);
  }, [open, selectedId, refreshDocs]);

  const openDoc = async (cid: string, did: string) => {
    const r = await api.getKnowledgeDoc(cid, did);
    if (r.status === 200 && 'content' in r.data) {
      setSelectedDocId(did);
      setDocIdInput(did);
      setDocContent(r.data.content);
    } else {
      setStatusMsg(`Gagal memuat dokumen "${did}"`);
    }
  };

  const saveCollection = async () => {
    const id = colId.trim();
    if (!ID_RE.test(id)) return setStatusMsg('ID koleksi hanya boleh huruf, angka, _ dan -');
    if (!colName.trim()) return setStatusMsg('Nama koleksi wajib diisi');
    const embedding: KnowledgeEmbeddingConfig | undefined = useEmb
      ? {
          provider: embProvider,
          model: embModel.trim(),
          ...(embBaseUrl.trim() && { baseUrl: embBaseUrl.trim() }),
          ...(embCred.trim() && { credential: embCred.trim() }),
        }
      : undefined;
    setBusy(true);
    setStatusMsg('');
    try {
      const r = await api.saveKnowledgeCollection(id, {
        name: colName.trim(),
        ...(colDesc.trim() && { description: colDesc.trim() }),
        ...(embedding && { embedding }),
      });
      if (r.status !== 200 || !('id' in r.data)) {
        setStatusMsg((r.data as { error?: string })?.error ?? `Gagal menyimpan (HTTP ${r.status})`);
        return;
      }
      setStatusMsg(`Koleksi "${id}" tersimpan`);
      await refreshAll(id);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const removeCollection = async () => {
    if (!selectedId) return;
    setBusy(true);
    try {
      const r = await api.deleteKnowledgeCollection(selectedId);
      if (r.status !== 204) {
        setStatusMsg(`Gagal menghapus koleksi (HTTP ${r.status})`);
        return;
      }
      setStatusMsg(`Koleksi "${selectedId}" dihapus`);
      await refreshAll(null);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const saveDoc = async () => {
    if (!selectedId) return;
    const did = docIdInput.trim();
    if (!ID_RE.test(did) || did === '_meta') return setStatusMsg('ID dokumen tidak valid (dan tidak boleh "_meta")');
    setBusy(true);
    setStatusMsg('');
    try {
      const r = await api.saveKnowledgeDoc(selectedId, did, docContent);
      if (r.status !== 200 || !('chunkCount' in r.data)) {
        setStatusMsg((r.data as { error?: string })?.error ?? `Gagal menyimpan dokumen (HTTP ${r.status})`);
        return;
      }
      setSelectedDocId(did);
      setStatusMsg(`Dokumen "${did}" tersimpan (${r.data.chunkCount} chunk)`);
      await refreshDocs(selectedId);
      await refreshAll(selectedId);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const removeDoc = async (did: string) => {
    if (!selectedId) return;
    setBusy(true);
    try {
      const r = await api.deleteKnowledgeDoc(selectedId, did);
      if (r.status !== 204) {
        setStatusMsg(`Gagal menghapus dokumen (HTTP ${r.status})`);
        return;
      }
      if (selectedDocId === did) {
        setSelectedDocId(null);
        setDocIdInput('');
        setDocContent('');
      }
      setStatusMsg(`Dokumen "${did}" dihapus`);
      await refreshDocs(selectedId);
      await refreshAll(selectedId);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const runSearch = async () => {
    if (!selectedId) return;
    setBusy(true);
    setStatusMsg('');
    try {
      const r = await api.searchKnowledge(selectedId, searchQuery, searchTopK);
      if (r.status !== 200 || !('chunks' in r.data)) {
        setStatusMsg((r.data as { error?: string })?.error ?? `Pencarian gagal (HTTP ${r.status})`);
        return;
      }
      setSearchRes(r.data);
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'mt-1 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-2.5 py-1.5 text-[12px] text-ink focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25';

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      aria-labelledby="knowledge-title"
      className="m-auto w-[min(920px,calc(100vw-2rem))] max-h-[min(88vh,820px)] overflow-hidden rounded-[14px] border border-border bg-surface p-0 text-ink shadow-2xl backdrop:bg-pine-950/45"
    >
      <div className="flex max-h-[min(88vh,820px)] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-[10px] bg-[#047857] text-white">
              <Icon icon="lucide:book-open" className="size-4" />
            </span>
            <div>
              <h2 id="knowledge-title" className="text-[15px] font-bold text-ink">
                Manajemen Knowledge Markdown
              </h2>
              <p className="text-[12px] text-ink-muted">Kelola koleksi, dokumen `.md`, pengaturan Embedding, dan uji Hybrid Search.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog Knowledge"
            className="rounded-[5px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <Icon icon="lucide:x" className="size-4" />
          </button>
        </header>

        {statusMsg && (
          <div className="border-b border-border bg-surface-subtle px-5 py-2 font-mono text-[11px] text-ink">
            {statusMsg}
          </div>
        )}

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[310px_1fr]">
          {/* Kolom Kiri: Daftar & Form Koleksi */}
          <div className="flex min-h-0 flex-col border-b border-border bg-surface-subtle md:border-r md:border-b-0">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="text-[12px] font-bold text-ink">Koleksi ({collections.length})</span>
              <button
                type="button"
                onClick={() => loadCollectionForm(null)}
                className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink hover:border-pine-800"
              >
                <Icon icon="lucide:plus" className="size-3" /> Baru
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              <ul className="space-y-1">
                {collections.map((c) => {
                  const active = c.id === selectedId;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => loadCollectionForm(c)}
                        className={`w-full rounded-[8px] border px-2.5 py-2 text-left transition-colors ${
                          active ? 'border-transit bg-surface shadow-xs ring-2 ring-transit/15' : 'border-border bg-surface/60 hover:bg-surface'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] font-semibold text-ink">{c.name}</span>
                          <span className="shrink-0 rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                            {c.hasEmbedding ? 'Hybrid' : 'FTS5'}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-ink-muted">
                          <span className="truncate">{c.id}</span>
                          <span>
                            {c.docCount} doc · {c.chunkCount} chunk
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
                {collections.length === 0 && (
                  <li className="rounded border border-dashed border-border-strong p-2.5 text-[12px] text-ink-muted">
                    Belum ada koleksi. Buat koleksi baru di bawah.
                  </li>
                )}
              </ul>

              <div className="space-y-2.5 border-t border-border pt-3">
                <div className="text-[12px] font-bold text-ink">{selectedId ? `Edit Koleksi "${selectedId}"` : 'Buat Koleksi Baru'}</div>
                <label className="block">
                  <span className="text-[11px] font-semibold text-ink">ID Koleksi</span>
                  <input
                    value={colId}
                    disabled={selectedId !== null}
                    onChange={(e) => setColId(e.target.value)}
                    placeholder="mis. sop-kantor"
                    className={`${inputClass} font-mono disabled:opacity-60`}
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-ink">Nama</span>
                  <input value={colName} onChange={(e) => setColName(e.target.value)} className={inputClass} />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-ink">Deskripsi (opsional)</span>
                  <input value={colDesc} onChange={(e) => setColDesc(e.target.value)} className={inputClass} />
                </label>

                <label className="flex items-center gap-2 pt-1 text-[12px] font-medium text-ink">
                  <input type="checkbox" checked={useEmb} onChange={(e) => setUseEmb(e.target.checked)} />
                  Aktifkan Hybrid Search (Embedding)
                </label>

                {useEmb && (
                  <div className="space-y-2 rounded-[5px] border border-border bg-surface p-2.5">
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink">Provider Embedding</span>
                      <select
                        value={embProvider}
                        onChange={(e) => setEmbProvider(e.target.value as 'openai' | 'ollama' | 'custom-url')}
                        className={inputClass}
                      >
                        <option value="openai">openai</option>
                        <option value="ollama">ollama</option>
                        <option value="custom-url">custom-url</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink">Model Embedding</span>
                      <input value={embModel} onChange={(e) => setEmbModel(e.target.value)} className={`${inputClass} font-mono`} />
                    </label>
                    {embProvider === 'custom-url' && (
                      <label className="block">
                        <span className="text-[11px] font-semibold text-ink">Base URL</span>
                        <input
                          value={embBaseUrl}
                          onChange={(e) => setEmbBaseUrl(e.target.value)}
                          placeholder="http://host:11434/v1"
                          className={`${inputClass} font-mono`}
                        />
                      </label>
                    )}
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink">Credential (key di workflows/.env)</span>
                      <input
                        list={credListId}
                        value={embCred}
                        onChange={(e) => setEmbCred(e.target.value)}
                        placeholder="mis. OPENAI_API_KEY"
                        className={`${inputClass} font-mono`}
                      />
                      <datalist id={credListId}>
                        {sharedCreds.map((c) => (
                          <option key={c.name} value={c.name} />
                        ))}
                      </datalist>
                    </label>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={saveCollection}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
                  >
                    <Icon icon="lucide:save" className="size-3.5" />
                    Simpan Koleksi
                  </button>
                  {selectedId && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={removeCollection}
                      aria-label="Hapus koleksi"
                      className="inline-flex items-center justify-center rounded-[5px] border border-fail/35 bg-surface px-2.5 py-1.5 text-[12px] font-semibold text-fail hover:bg-[#FEF2F2] disabled:opacity-50"
                    >
                      <Icon icon="lucide:trash" className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Kolom Kanan: Dokumen & Search Playground */}
          <div className="flex min-h-0 flex-col overflow-hidden bg-surface">
            {selectedId ? (
              <>
                <div className="flex items-center gap-2 border-b border-border px-4 py-2">
                  <button
                    type="button"
                    onClick={() => setTab('docs')}
                    className={`rounded-[4px] px-3 py-1 text-[12px] font-semibold ${
                      tab === 'docs' ? 'bg-canvas text-ink' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Dokumen Markdown ({docs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('search')}
                    className={`rounded-[4px] px-3 py-1 text-[12px] font-semibold ${
                      tab === 'search' ? 'bg-canvas text-ink' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Uji Pencarian
                  </button>
                </div>

                {tab === 'docs' ? (
                  <div className="flex-1 space-y-3 overflow-y-auto p-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDocId(null);
                          setDocIdInput('');
                          setDocContent('');
                        }}
                        className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-subtle px-2 py-1 text-[11px] font-semibold text-ink hover:border-pine-800"
                      >
                        <Icon icon="lucide:plus" className="size-3" /> Dokumen Baru
                      </button>
                      {docs.map((d) => (
                        <button
                          key={d.docId}
                          type="button"
                          onClick={() => void openDoc(selectedId, d.docId)}
                          className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] ${
                            selectedDocId === d.docId
                              ? 'border-pine-800 bg-[#ECFDF5] font-semibold text-[#065F46]'
                              : 'border-border bg-surface text-ink hover:bg-canvas'
                          }`}
                        >
                          <span>{d.docId}.md</span>
                          <span className="text-[10px] text-ink-muted">({d.chunkCount})</span>
                        </button>
                      ))}
                    </div>

                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink">ID Dokumen</span>
                      <input
                        value={docIdInput}
                        onChange={(e) => setDocIdInput(e.target.value)}
                        placeholder="mis. panduan-cuti"
                        className={`${inputClass} font-mono`}
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink">Konten Markdown</span>
                      <textarea
                        rows={11}
                        value={docContent}
                        onChange={(e) => setDocContent(e.target.value)}
                        placeholder="# Judul Dokumen&#10;&#10;Tulis isi pengetahuan dalam format Markdown..."
                        className={`${inputClass} font-mono`}
                      />
                    </label>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={saveDoc}
                        className="inline-flex items-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
                      >
                        <Icon icon="lucide:save" className="size-3.5" /> Simpan & Indeks
                      </button>
                      {selectedDocId && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void removeDoc(selectedDocId)}
                          className="inline-flex items-center gap-1.5 rounded-[5px] border border-fail/35 bg-surface px-3 py-1.5 text-[12px] font-semibold text-fail hover:bg-[#FEF2F2] disabled:opacity-50"
                        >
                          <Icon icon="lucide:trash" className="size-3.5" /> Hapus Dokumen
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 space-y-3 overflow-y-auto p-4">
                    <div className="flex items-end gap-2">
                      <label className="flex-1">
                        <span className="text-[11px] font-semibold text-ink">Query</span>
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Ketik pertanyaan atau kata kunci..."
                          className={inputClass}
                        />
                      </label>
                      <label className="w-20">
                        <span className="text-[11px] font-semibold text-ink">topK</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={searchTopK}
                          onChange={(e) => setSearchTopK(Number(e.target.value) || 5)}
                          className={`${inputClass} font-mono`}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={runSearch}
                        className="inline-flex items-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
                      >
                        <Icon icon="lucide:sparkles" className="size-3.5" /> Cari
                      </button>
                    </div>

                    {searchRes && (
                      <div className="space-y-3">
                        <div className="text-[12px] font-semibold text-ink">
                          Ditemukan {searchRes.chunks.length} chunk
                        </div>
                        {searchRes.chunks.map((ch, idx) => (
                          <div key={idx} className="rounded-[5px] border border-border bg-surface-subtle p-3">
                            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                              <span className="font-semibold text-ink">
                                [{ch.docId}] {ch.heading || '(tanpa heading)'}
                              </span>
                              <span className="rounded bg-canvas px-1.5 py-0.5 text-ink-muted">score {ch.score}</span>
                            </div>
                            <pre className="mt-2 whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-ink">{ch.content}</pre>
                          </div>
                        ))}
                        {searchRes.context && (
                          <details className="rounded-[5px] border border-border bg-canvas p-3">
                            <summary className="cursor-pointer text-[12px] font-semibold text-ink">
                              Pratinjau &#123;&#123; json.knowledge.context &#125;&#125;
                            </summary>
                            <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-ink">
                              {searchRes.context}
                            </pre>
                          </details>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
                <Icon icon="lucide:database" className="size-7 text-ink-muted" />
                <p className="mt-2 text-[13px] font-semibold text-ink">Pilih atau buat Koleksi Knowledge</p>
                <p className="mt-1 max-w-xs text-[12px] text-ink-muted">
                  Simpan dokumen Markdown per koleksi, lalu gunakan di Knowledge Node atau sebagai Tool di Agent Node.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
