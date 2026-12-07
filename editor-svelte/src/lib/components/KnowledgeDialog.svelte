<script lang="ts">
  import { untrack } from 'svelte';
  import { api } from '../api.ts';
  import type {
    CredentialInfo,
    KnowledgeCollectionSummary,
    KnowledgeDocSummary,
    KnowledgeEmbeddingConfig,
    KnowledgeSearchResult,
  } from '../catalog.ts';
  import Icon from './Icon.svelte';

  type Props = {
    open: boolean;
    onClose: () => void;
    onChanged: () => void;
  };

  let { open, onClose, onChanged }: Props = $props();

  const ID_RE = /^[\w-]+$/;
  const credListId = $props.id();

  let dialogEl: HTMLDialogElement | undefined = $state();
  let collections = $state<KnowledgeCollectionSummary[]>([]);
  let sharedCreds = $state<CredentialInfo[]>([]);
  let selectedId = $state<string | null>(null);
  let tab = $state<'docs' | 'search'>('docs');
  let statusMsg = $state('');
  let busy = $state(false);

  // Form Koleksi
  let colId = $state('');
  let colName = $state('');
  let colDesc = $state('');
  let useEmb = $state(false);
  let embProvider = $state<'openai' | 'ollama' | 'custom-url'>('openai');
  let embModel = $state('text-embedding-3-small');
  let embBaseUrl = $state('');
  let embCred = $state('OPENAI_API_KEY');

  // Dokumen
  let docs = $state<KnowledgeDocSummary[]>([]);
  let selectedDocId = $state<string | null>(null);
  let docIdInput = $state('');
  let docContent = $state('');

  // Search Playground
  let searchQuery = $state('');
  let searchTopK = $state(5);
  let searchRes = $state<KnowledgeSearchResult | null>(null);

  function loadCollectionForm(c: KnowledgeCollectionSummary | null) {
    if (!c) {
      selectedId = null;
      colId = '';
      colName = '';
      colDesc = '';
      useEmb = false;
      embProvider = 'openai';
      embModel = 'text-embedding-3-small';
      embBaseUrl = '';
      embCred = 'OPENAI_API_KEY';
      docs = [];
      selectedDocId = null;
      docIdInput = '';
      docContent = '';
      searchRes = null;
      return;
    }
    selectedId = c.id;
    colId = c.id;
    colName = c.name;
    colDesc = c.description ?? '';
    useEmb = Boolean(c.embedding);
    embProvider = c.embedding?.provider ?? 'openai';
    embModel = c.embedding?.model ?? 'text-embedding-3-small';
    embBaseUrl = c.embedding?.baseUrl ?? '';
    embCred = c.embedding?.credential ?? '';
    searchRes = null;
  }

  async function refreshAll(keepId?: string | null) {
    const [colRes, credRes] = await Promise.all([api.listKnowledge(), api.listSharedCredentials()]);
    if (colRes.status === 200 && Array.isArray(colRes.data)) {
      collections = colRes.data;
      const targetId = keepId !== undefined ? keepId : untrack(() => selectedId);
      const found = targetId ? colRes.data.find((x) => x.id === targetId) ?? null : colRes.data[0] ?? null;
      loadCollectionForm(found);
    }
    if (credRes.status === 200 && Array.isArray(credRes.data?.credentials)) {
      sharedCreds = credRes.data.credentials;
    }
  }

  async function refreshDocs(cid: string) {
    const r = await api.listKnowledgeDocs(cid);
    docs = r.status === 200 && Array.isArray(r.data) ? r.data : [];
  }

  $effect(() => {
    if (!dialogEl) return;
    if (open && !dialogEl.open) {
      dialogEl.showModal();
      void refreshAll(untrack(() => selectedId));
    }
    if (!open && dialogEl.open) dialogEl.close();
  });

  $effect(() => {
    if (open && selectedId) {
      void refreshDocs(selectedId);
    }
  });

  async function openDoc(cid: string, did: string) {
    const r = await api.getKnowledgeDoc(cid, did);
    if (r.status === 200 && 'content' in r.data) {
      selectedDocId = did;
      docIdInput = did;
      docContent = r.data.content;
    } else {
      statusMsg = `Gagal memuat dokumen "${did}"`;
    }
  }

  async function saveCollection() {
    const id = colId.trim();
    if (!ID_RE.test(id)) {
      statusMsg = 'ID koleksi hanya boleh huruf, angka, _ dan -';
      return;
    }
    if (!colName.trim()) {
      statusMsg = 'Nama koleksi wajib diisi';
      return;
    }
    const embedding: KnowledgeEmbeddingConfig | undefined = useEmb
      ? {
          provider: embProvider,
          model: embModel.trim(),
          ...(embBaseUrl.trim() && { baseUrl: embBaseUrl.trim() }),
          ...(embCred.trim() && { credential: embCred.trim() }),
        }
      : undefined;
    busy = true;
    statusMsg = '';
    try {
      const r = await api.saveKnowledgeCollection(id, {
        name: colName.trim(),
        ...(colDesc.trim() && { description: colDesc.trim() }),
        ...(embedding && { embedding }),
      });
      if (r.status !== 200 || !('id' in r.data)) {
        statusMsg = (r.data as { error?: string })?.error ?? `Gagal menyimpan (HTTP ${r.status})`;
        return;
      }
      statusMsg = `Koleksi "${id}" tersimpan`;
      await refreshAll(id);
      onChanged();
    } finally {
      busy = false;
    }
  }

  async function removeCollection() {
    if (!selectedId) return;
    const target = selectedId;
    busy = true;
    try {
      const r = await api.deleteKnowledgeCollection(target);
      if (r.status !== 204) {
        statusMsg = `Gagal menghapus koleksi (HTTP ${r.status})`;
        return;
      }
      statusMsg = `Koleksi "${target}" dihapus`;
      await refreshAll(null);
      onChanged();
    } finally {
      busy = false;
    }
  }

  async function saveDoc() {
    if (!selectedId) return;
    const did = docIdInput.trim();
    if (!ID_RE.test(did) || did === '_meta') {
      statusMsg = 'ID dokumen tidak valid (dan tidak boleh "_meta")';
      return;
    }
    busy = true;
    statusMsg = '';
    try {
      const r = await api.saveKnowledgeDoc(selectedId, did, docContent);
      if (r.status !== 200 || !('chunkCount' in r.data)) {
        statusMsg = (r.data as { error?: string })?.error ?? `Gagal menyimpan dokumen (HTTP ${r.status})`;
        return;
      }
      selectedDocId = did;
      statusMsg = `Dokumen "${did}" tersimpan (${r.data.chunkCount} chunk)`;
      await refreshDocs(selectedId);
      await refreshAll(selectedId);
      onChanged();
    } finally {
      busy = false;
    }
  }

  async function removeDoc(did: string) {
    if (!selectedId) return;
    busy = true;
    try {
      const r = await api.deleteKnowledgeDoc(selectedId, did);
      if (r.status !== 204) {
        statusMsg = `Gagal menghapus dokumen (HTTP ${r.status})`;
        return;
      }
      if (selectedDocId === did) {
        selectedDocId = null;
        docIdInput = '';
        docContent = '';
      }
      statusMsg = `Dokumen "${did}" dihapus`;
      await refreshDocs(selectedId);
      await refreshAll(selectedId);
      onChanged();
    } finally {
      busy = false;
    }
  }

  async function runSearch() {
    if (!selectedId) return;
    busy = true;
    statusMsg = '';
    try {
      const r = await api.searchKnowledge(selectedId, searchQuery, searchTopK);
      if (r.status !== 200 || !('chunks' in r.data)) {
        statusMsg = (r.data as { error?: string })?.error ?? `Pencarian gagal (HTTP ${r.status})`;
        return;
      }
      searchRes = r.data;
    } finally {
      busy = false;
    }
  }

  const inputClass =
    'mt-1 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-2.5 py-1.5 text-[12px] text-ink focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25';
</script>

<dialog
  bind:this={dialogEl}
  onclose={onClose}
  onclick={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
  aria-labelledby="knowledge-title"
  class="m-auto w-[min(920px,calc(100vw-2rem))] max-h-[min(88vh,820px)] overflow-hidden rounded-[14px] border border-border bg-surface p-0 text-ink shadow-2xl backdrop:bg-pine-950/45"
>
  <div class="flex max-h-[min(88vh,820px)] flex-col">
    <header class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3.5">
      <div class="flex items-center gap-2.5">
        <span class="flex size-8 items-center justify-center rounded-[10px] bg-[#047857] text-white">
          <Icon icon="lucide:book-open" class="size-4" />
        </span>
        <div>
          <h2 id="knowledge-title" class="text-[15px] font-bold text-ink">Manajemen Knowledge Markdown</h2>
          <p class="text-[12px] text-ink-muted">Kelola koleksi, dokumen `.md`, pengaturan Embedding, dan uji Hybrid Search.</p>
        </div>
      </div>
      <button
        type="button"
        onclick={onClose}
        aria-label="Tutup dialog Knowledge"
        class="rounded-[5px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
      >
        <Icon icon="lucide:x" class="size-4" />
      </button>
    </header>

    {#if statusMsg}
      <div class="border-b border-border bg-surface-subtle px-5 py-2 font-mono text-[11px] text-ink">
        {statusMsg}
      </div>
    {/if}

    <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[310px_1fr]">
      <div class="flex min-h-0 flex-col border-b border-border bg-surface-subtle md:border-r md:border-b-0">
        <div class="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span class="text-[12px] font-bold text-ink">Koleksi ({collections.length})</span>
          <button
            type="button"
            onclick={() => loadCollectionForm(null)}
            class="inline-flex items-center gap-1 rounded border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink hover:border-pine-800"
          >
            <Icon icon="lucide:plus" class="size-3" /> Baru
          </button>
        </div>

        <div class="flex-1 space-y-4 overflow-y-auto p-4">
          <ul class="space-y-1">
            {#each collections as c (c.id)}
              {@const active = c.id === selectedId}
              <li>
                <button
                  type="button"
                  onclick={() => loadCollectionForm(c)}
                  class="w-full rounded-[8px] border px-2.5 py-2 text-left transition-colors {active
                    ? 'border-transit bg-surface shadow-xs ring-2 ring-transit/15'
                    : 'border-border bg-surface/60 hover:bg-surface'}"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate text-[12px] font-semibold text-ink">{c.name}</span>
                    <span class="shrink-0 rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                      {c.hasEmbedding ? 'Hybrid' : 'FTS5'}
                    </span>
                  </div>
                  <div class="mt-0.5 flex items-center justify-between font-mono text-[10px] text-ink-muted">
                    <span class="truncate">{c.id}</span>
                    <span>{c.docCount} doc · {c.chunkCount} chunk</span>
                  </div>
                </button>
              </li>
            {/each}
            {#if collections.length === 0}
              <li class="rounded border border-dashed border-border-strong p-2.5 text-[12px] text-ink-muted">
                Belum ada koleksi. Buat koleksi baru di bawah.
              </li>
            {/if}
          </ul>

          <div class="space-y-2.5 border-t border-border pt-3">
            <div class="text-[12px] font-bold text-ink">{selectedId ? `Edit Koleksi "${selectedId}"` : 'Buat Koleksi Baru'}</div>
            <label class="block">
              <span class="text-[11px] font-semibold text-ink">ID Koleksi</span>
              <input
                bind:value={colId}
                disabled={selectedId !== null}
                placeholder="mis. sop-kantor"
                class="{inputClass} font-mono disabled:opacity-60"
              />
            </label>
            <label class="block">
              <span class="text-[11px] font-semibold text-ink">Nama</span>
              <input bind:value={colName} class={inputClass} />
            </label>
            <label class="block">
              <span class="text-[11px] font-semibold text-ink">Deskripsi (opsional)</span>
              <input bind:value={colDesc} class={inputClass} />
            </label>

            <label class="flex items-center gap-2 pt-1 text-[12px] font-medium text-ink">
              <input type="checkbox" bind:checked={useEmb} />
              Aktifkan Hybrid Search (Embedding)
            </label>

            {#if useEmb}
              <div class="space-y-2 rounded-[5px] border border-border bg-surface p-2.5">
                <label class="block">
                  <span class="text-[11px] font-semibold text-ink">Provider Embedding</span>
                  <select bind:value={embProvider} class={inputClass}>
                    <option value="openai">openai</option>
                    <option value="ollama">ollama</option>
                    <option value="custom-url">custom-url</option>
                  </select>
                </label>
                <label class="block">
                  <span class="text-[11px] font-semibold text-ink">Model Embedding</span>
                  <input bind:value={embModel} class="{inputClass} font-mono" />
                </label>
                {#if embProvider === 'custom-url'}
                  <label class="block">
                    <span class="text-[11px] font-semibold text-ink">Base URL</span>
                    <input bind:value={embBaseUrl} placeholder="http://host:11434/v1" class="{inputClass} font-mono" />
                  </label>
                {/if}
                <label class="block">
                  <span class="text-[11px] font-semibold text-ink">Credential (key di workflows/.env)</span>
                  <input list={credListId} bind:value={embCred} placeholder="mis. OPENAI_API_KEY" class="{inputClass} font-mono" />
                  <datalist id={credListId}>
                    {#each sharedCreds as c (c.name)}
                      <option value={c.name}></option>
                    {/each}
                  </datalist>
                </label>
              </div>
            {/if}

            <div class="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onclick={saveCollection}
                class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
              >
                <Icon icon="lucide:save" class="size-3.5" />
                Simpan Koleksi
              </button>
              {#if selectedId}
                <button
                  type="button"
                  disabled={busy}
                  onclick={removeCollection}
                  aria-label="Hapus koleksi"
                  class="inline-flex items-center justify-center rounded-[5px] border border-fail/35 bg-surface px-2.5 py-1.5 text-[12px] font-semibold text-fail hover:bg-[#FEF2F2] disabled:opacity-50"
                >
                  <Icon icon="lucide:trash" class="size-3.5" />
                </button>
              {/if}
            </div>
          </div>
        </div>
      </div>

      <div class="flex min-h-0 flex-col overflow-hidden bg-surface">
        {#if selectedId}
          <div class="flex items-center gap-2 border-b border-border px-4 py-2">
            <button
              type="button"
              onclick={() => (tab = 'docs')}
              class="rounded-[4px] px-3 py-1 text-[12px] font-semibold {tab === 'docs' ? 'bg-canvas text-ink' : 'text-ink-muted hover:text-ink'}"
            >
              Dokumen Markdown ({docs.length})
            </button>
            <button
              type="button"
              onclick={() => (tab = 'search')}
              class="rounded-[4px] px-3 py-1 text-[12px] font-semibold {tab === 'search' ? 'bg-canvas text-ink' : 'text-ink-muted hover:text-ink'}"
            >
              Uji Pencarian
            </button>
          </div>

          {#if tab === 'docs'}
            <div class="flex-1 space-y-3 overflow-y-auto p-4">
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onclick={() => {
                    selectedDocId = null;
                    docIdInput = '';
                    docContent = '';
                  }}
                  class="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-subtle px-2 py-1 text-[11px] font-semibold text-ink hover:border-pine-800"
                >
                  <Icon icon="lucide:plus" class="size-3" /> Dokumen Baru
                </button>
                {#each docs as d (d.docId)}
                  <button
                    type="button"
                    onclick={() => void openDoc(selectedId!, d.docId)}
                    class="inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] {selectedDocId === d.docId
                      ? 'border-pine-800 bg-[#ECFDF5] font-semibold text-[#065F46]'
                      : 'border-border bg-surface text-ink hover:bg-canvas'}"
                  >
                    <span>{d.docId}.md</span>
                    <span class="text-[10px] text-ink-muted">({d.chunkCount})</span>
                  </button>
                {/each}
              </div>

              <label class="block">
                <span class="text-[11px] font-semibold text-ink">ID Dokumen</span>
                <input bind:value={docIdInput} placeholder="mis. panduan-cuti" class="{inputClass} font-mono" />
              </label>
              <label class="block">
                <span class="text-[11px] font-semibold text-ink">Konten Markdown</span>
                <textarea
                  rows={11}
                  bind:value={docContent}
                  placeholder="# Judul Dokumen&#10;&#10;Tulis isi pengetahuan dalam format Markdown..."
                  class="{inputClass} font-mono"
                ></textarea>
              </label>
              <div class="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onclick={saveDoc}
                  class="inline-flex items-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
                >
                  <Icon icon="lucide:save" class="size-3.5" /> Simpan & Indeks
                </button>
                {#if selectedDocId}
                  <button
                    type="button"
                    disabled={busy}
                    onclick={() => void removeDoc(selectedDocId!)}
                    class="inline-flex items-center gap-1.5 rounded-[5px] border border-fail/35 bg-surface px-3 py-1.5 text-[12px] font-semibold text-fail hover:bg-[#FEF2F2] disabled:opacity-50"
                  >
                    <Icon icon="lucide:trash" class="size-3.5" /> Hapus Dokumen
                  </button>
                {/if}
              </div>
            </div>
          {:else}
            <div class="flex-1 space-y-3 overflow-y-auto p-4">
              <div class="flex items-end gap-2">
                <label class="flex-1">
                  <span class="text-[11px] font-semibold text-ink">Query</span>
                  <input bind:value={searchQuery} placeholder="Ketik pertanyaan atau kata kunci..." class={inputClass} />
                </label>
                <label class="w-20">
                  <span class="text-[11px] font-semibold text-ink">topK</span>
                  <input type="number" min={1} max={20} bind:value={searchTopK} class="{inputClass} font-mono" />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onclick={runSearch}
                  class="inline-flex items-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-coral-hover disabled:opacity-50"
                >
                  <Icon icon="lucide:sparkles" class="size-3.5" /> Cari
                </button>
              </div>

              {#if searchRes}
                <div class="space-y-3">
                  <div class="text-[12px] font-semibold text-ink">Ditemukan {searchRes.chunks.length} chunk</div>
                  {#each searchRes.chunks as ch, idx (idx)}
                    <div class="rounded-[5px] border border-border bg-surface-subtle p-3">
                      <div class="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span class="font-semibold text-ink">[{ch.docId}] {ch.heading || '(tanpa heading)'}</span>
                        <span class="rounded bg-canvas px-1.5 py-0.5 text-ink-muted">score {ch.score}</span>
                      </div>
                      <pre class="mt-2 whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-ink">{ch.content}</pre>
                    </div>
                  {/each}
                  {#if searchRes.context}
                    <details class="rounded-[5px] border border-border bg-canvas p-3">
                      <summary class="cursor-pointer text-[12px] font-semibold text-ink">
                        Pratinjau &#123;&#123; json.knowledge.context &#125;&#125;
                      </summary>
                      <pre class="mt-2 max-h-52 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-ink">{searchRes.context}</pre>
                    </details>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        {:else}
          <div class="flex flex-1 flex-col items-center justify-center p-6 text-center">
            <Icon icon="lucide:database" class="size-7 text-ink-muted" />
            <p class="mt-2 text-[13px] font-semibold text-ink">Pilih atau buat Koleksi Knowledge</p>
            <p class="mt-1 max-w-xs text-[12px] text-ink-muted">
              Simpan dokumen Markdown per koleksi, lalu gunakan di Knowledge Node atau sebagai Tool di Agent Node.
            </p>
          </div>
        {/if}
      </div>
    </div>
  </div>
</dialog>
