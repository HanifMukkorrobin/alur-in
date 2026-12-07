<script lang="ts">
  import {
    CATALOG,
    CATEGORIES,
    CATEGORY_META,
    NODE_TYPES,
    TONE_CLASSES,
    type ExecutionSummary,
    type NodeType,
  } from '../catalog.ts';
  import Icon from './Icon.svelte';

  const ID_PATTERN = /^[\w-]+$/;
  const darkFocus = 'focus-visible:outline-2 focus-visible:outline-pine-200 focus-visible:outline-offset-2';

  type Props = {
    workflows: { id: string; name: string | null }[];
    workflowsFailed: boolean;
    workflowId: string | null;
    executions: ExecutionSummary[];
    activeExecId: string | null;
    mobileOpen: boolean;
    onCloseMobile: () => void;
    onOpenWorkflow: (id: string) => void;
    onCreateWorkflow: (id: string) => void;
    onAddNode: (type: NodeType) => void;
    onOpenExecution: (id: string) => void;
    onDeleteExecution: (id: string) => Promise<void>;
    onClearExecutions: () => Promise<void>;
  };

  let {
    workflows,
    workflowsFailed,
    workflowId,
    executions,
    activeExecId,
    mobileOpen,
    onCloseMobile,
    onOpenWorkflow,
    onCreateWorkflow,
    onAddNode,
    onOpenExecution,
    onDeleteExecution,
    onClearExecutions,
  }: Props = $props();

  let creating = $state(false);
  let draftId = $state('');
  let createError = $state('');
  let createInputEl: HTMLInputElement | undefined = $state();
  let confirmClear = $state(false);
  let clearing = $state(false);
  let confirmDeleteExecId = $state<string | null>(null);
  let deletingExecId = $state<string | null>(null);

  const clearableCount = $derived(executions.filter((e) => e.status === 'success' || e.status === 'failed').length);

  const statusText = (s: ExecutionSummary['status']) =>
    s === 'success' ? 'Selesai' : s === 'failed' ? 'Gagal' : s === 'waiting' ? 'Persetujuan' : 'Berjalan';

  $effect(() => {
    void workflowId;
    confirmClear = false;
    confirmDeleteExecId = null;
  });

  $effect(() => {
    if (creating) createInputEl?.focus();
  });

  function submitCreate(e: SubmitEvent) {
    e.preventDefault();
    const id = draftId.trim();
    if (!id) {
      createError = 'ID workflow wajib diisi';
      return;
    }
    if (!ID_PATTERN.test(id)) {
      createError = 'Gunakan huruf, angka, _ atau -';
      return;
    }
    const existing = workflows.find((w) => w.id.toLowerCase() === id.toLowerCase());
    if (existing) {
      createError = `Workflow "${existing.id}" sudah ada`;
      return;
    }
    onCreateWorkflow(id);
    draftId = '';
    createError = '';
    creating = false;
  }
</script>

<aside
  aria-label="Navigasi Workflow"
  class="rail-scroll fixed inset-y-0 left-0 z-30 flex w-[264px] shrink-0 flex-col border-r border-pine-950 bg-pine-900 text-[#F1F5F9] transition-transform duration-200 ease-out lg:static lg:translate-x-0 {mobileOpen
    ? 'translate-x-0 shadow-2xl'
    : '-translate-x-full'}"
>
  <div class="flex h-[60px] shrink-0 items-center justify-between border-b border-white/10 px-4">
    <div class="flex items-center gap-2.5">
      <span class="flex size-8 items-center justify-center rounded-[10px] bg-transit text-white shadow-xs">
        <Icon icon="lucide:route" class="size-4" />
      </span>
      <div>
        <span class="block text-[16px] font-extrabold leading-tight tracking-tight text-white">alur-in</span>
        <span class="block text-[11px] font-medium text-[#94A3B8]">Peta Alur Otomatis</span>
      </div>
    </div>
    <button
      type="button"
      onclick={onCloseMobile}
      aria-label="Tutup menu kiri"
      class="rounded-[8px] p-1.5 text-pine-100 hover:bg-pine-800 hover:text-white lg:hidden {darkFocus}"
    >
      <Icon icon="lucide:x" class="size-4" />
    </button>
  </div>

  <div class="rail-scroll flex-1 overflow-y-auto px-3 py-3.5">
    <section>
      <div class="mb-2 flex items-center justify-between">
        <h2 class="text-[12px] font-bold text-white">Daftar Alur Kerja</h2>
        <button
          type="button"
          onclick={() => {
            creating = !creating;
            createError = '';
          }}
          class="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-white transition-all hover:bg-white/20 active:scale-[0.97] {darkFocus}"
        >
          <Icon icon={creating ? 'lucide:x' : 'lucide:plus'} class="size-3" />
          {creating ? 'Batal' : 'Buat Baru'}
        </button>
      </div>

      {#if creating}
        <form onsubmit={submitCreate} class="animate-panel-enter mb-2.5 rounded-[10px] border border-white/15 bg-pine-800/90 p-2.5">
          <label class="block text-[11px] font-semibold text-pine-100">
            Nama singkat (ID alur)
            <input
              bind:this={createInputEl}
              value={draftId}
              oninput={(e) => {
                draftId = e.currentTarget.value;
                createError = '';
              }}
              placeholder="mis. balas-tiket"
              class="mt-1 w-full rounded-[8px] border border-white/25 bg-pine-900 px-2.5 py-1.5 font-mono text-[12px] text-white placeholder:text-[#94A3B8] focus:outline-2 focus:outline-pine-200 focus:outline-offset-1"
            />
          </label>
          {#if createError}
            <p class="mt-1 text-[11px] font-medium text-[#FCA5A5]">{createError}</p>
          {/if}
          <div class="mt-2 flex justify-end">
            <button
              type="submit"
              class="rounded-[8px] bg-transit px-3 py-1 text-[11px] font-bold text-white transition-all hover:bg-transit-hover active:scale-[0.97] {darkFocus}"
            >
              Mulai Buat Alur
            </button>
          </div>
        </form>
      {/if}

      <ul class="space-y-1">
        {#each workflows as w (w.id)}
          {@const active = w.id === workflowId}
          <li>
            <button
              type="button"
              onclick={() => {
                onOpenWorkflow(w.id);
                onCloseMobile();
              }}
              class="w-full rounded-[9px] px-2.5 py-1.5 text-left transition-all active:scale-[0.99] {darkFocus} {active
                ? 'bg-transit text-white shadow-sm ring-1 ring-white/25'
                : 'text-[#E2E8F0] hover:bg-pine-800 hover:text-white'}"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-[13px] font-bold">{w.name ?? w.id}</span>
                {#if active}
                  <span class="size-2 shrink-0 rounded-full bg-white"></span>
                {/if}
              </div>
              <div class="truncate font-mono text-[10px] {active ? 'text-[#E0F2FE]' : 'text-[#94A3B8]'}">{w.id}</div>
            </button>
          </li>
        {/each}
        {#if workflows.length === 0}
          <li class="rounded-[9px] border border-dashed border-white/20 px-2.5 py-2 text-[12px] text-[#CBD5E1]">
            {workflowsFailed ? 'Gagal memuat daftar Workflow. Pastikan server engine aktif.' : 'Belum ada alur tersimpan. Klik "Buat Baru".'}
          </li>
        {/if}
      </ul>
    </section>

    {#if workflowId}
      <section class="mt-4 border-t border-white/10 pt-3.5">
        <div class="mb-2 flex items-center justify-between">
          <h2 class="text-[12px] font-bold text-white">Tambah Langkah</h2>
          <span class="text-[10px] text-[#94A3B8]">Klik untuk tambah</span>
        </div>
        {#each CATEGORIES as category (category)}
          {@const catMeta = CATEGORY_META[category]}
          <div class="mb-2.5 last:mb-0">
            <h3 class="mb-1 text-[10px] font-bold text-[#94A3B8]">{catMeta.title}</h3>
            <div class="grid grid-cols-2 gap-1.5">
              {#each NODE_TYPES.filter((type) => CATALOG[type].category === category) as type (type)}
                {@const spec = CATALOG[type]}
                {@const tone = TONE_CLASSES[spec.tone]}
                <button
                  type="button"
                  onclick={() => {
                    onAddNode(type);
                    onCloseMobile();
                  }}
                  title={`${spec.friendlyLabel} (${spec.label}) — ${spec.plainHint}`}
                  class="group flex items-center gap-1.5 rounded-[8px] border border-white/10 bg-pine-800/80 px-2 py-1.5 text-left transition-all hover:border-white/25 hover:bg-pine-800 active:scale-[0.97] {darkFocus}"
                >
                  <span class="flex size-5 shrink-0 items-center justify-center rounded-[6px] {tone.header}">
                    <Icon icon={spec.icon} class="size-3" />
                  </span>
                  <span class="min-w-0 truncate text-[11px] font-bold text-white">{spec.shortLabel}</span>
                </button>
              {/each}
            </div>
          </div>
        {/each}
      </section>

      <section class="mt-4 border-t border-white/10 pt-3.5">
        <div class="mb-2 flex items-center justify-between gap-2">
          <h2 class="text-[12px] font-bold text-white">Riwayat Jalan</h2>
          <div class="flex items-center gap-1.5">
            {#if clearableCount > 0 && !confirmClear}
              <button
                type="button"
                onclick={() => {
                  confirmClear = true;
                  confirmDeleteExecId = null;
                }}
                title="Hapus semua riwayat selesai (success/failed)"
                class="rounded-full border border-white/20 px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1] transition-colors hover:border-[#FCA5A5]/60 hover:bg-pine-800 hover:text-white {darkFocus}"
              >
                Bersihkan
              </button>
            {/if}
            <Icon icon="lucide:clock" class="size-3.5 text-[#94A3B8]" />
          </div>
        </div>
        {#if confirmClear}
          <div class="animate-panel-enter mb-2 flex items-center justify-between gap-2 rounded-[8px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2.5 py-1.5 text-[11px]">
            <span class="text-[#FECACA]">Hapus {clearableCount} riwayat?</span>
            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={clearing}
                onclick={async () => {
                  clearing = true;
                  try {
                    await onClearExecutions();
                    confirmClear = false;
                  } finally {
                    clearing = false;
                  }
                }}
                class="rounded bg-fail px-2 py-0.5 font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 {darkFocus}"
              >
                {clearing ? '…' : 'Hapus'}
              </button>
              <button
                type="button"
                disabled={clearing}
                onclick={() => (confirmClear = false)}
                class="rounded px-1.5 py-0.5 text-[#CBD5E1] hover:bg-pine-800 {darkFocus}"
              >
                Batal
              </button>
            </div>
          </div>
        {/if}
        <ul class="space-y-1">
          {#each executions as e (e.id)}
            {@const active = e.id === activeExecId}
            {@const confirmingWait = confirmDeleteExecId === e.id}
            {@const deleting = deletingExecId === e.id}
            <li class="space-y-1">
              <div class="group flex items-center gap-1">
                <button
                  type="button"
                  onclick={() => {
                    onOpenExecution(e.id);
                    onCloseMobile();
                  }}
                  class="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[11px] tabular-nums transition-all active:scale-[0.99] {darkFocus} {active
                    ? 'bg-transit text-white ring-1 ring-white/25'
                    : 'bg-pine-800/40 text-[#E2E8F0] hover:bg-pine-800 hover:text-white'}"
                >
                  <span class="flex min-w-0 items-center gap-1.5">
                    <Icon
                      icon={e.status === 'success'
                        ? 'lucide:circle-check'
                        : e.status === 'failed'
                          ? 'lucide:circle-x'
                          : e.status === 'waiting'
                            ? 'lucide:user-check'
                            : 'lucide:loader-circle'}
                      class="size-3.5 shrink-0 {e.status === 'success'
                        ? 'text-[#4ADE80]'
                        : e.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : e.status === 'waiting'
                            ? 'text-[#5EEAD4]'
                            : 'animate-spin text-pine-100'}"
                    />
                    <span class="truncate font-mono">{new Date(e.startedAt).toLocaleTimeString('id-ID')}</span>
                  </span>
                  <span
                    class="shrink-0 font-semibold {active
                      ? 'text-white'
                      : e.status === 'success'
                        ? 'text-[#86EFAC]'
                        : e.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : e.status === 'waiting'
                            ? 'text-[#5EEAD4]'
                            : 'text-pine-100'}"
                  >
                    {statusText(e.status)}
                  </span>
                </button>
                {#if e.status !== 'running'}
                  <button
                    type="button"
                    disabled={deleting}
                    aria-label="Hapus execution {e.id}"
                    title="Hapus riwayat execution"
                    onclick={async () => {
                      if (e.status === 'waiting') {
                        confirmDeleteExecId = confirmingWait ? null : e.id;
                        return;
                      }
                      deletingExecId = e.id;
                      try {
                        await onDeleteExecution(e.id);
                      } finally {
                        deletingExecId = null;
                      }
                    }}
                    class="shrink-0 rounded-[8px] p-1 text-[#94A3B8] opacity-75 transition-colors hover:bg-pine-800 hover:text-[#FCA5A5] hover:opacity-100 disabled:opacity-40 {darkFocus}"
                  >
                    <Icon icon="lucide:trash" class="size-3.5" />
                  </button>
                {/if}
              </div>
              {#if confirmingWait}
                <div class="flex items-center justify-between gap-2 rounded-[8px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2 py-1 text-[11px]">
                  <span class="text-[#FECACA]">Hapus waiting?</span>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={deleting}
                      onclick={async () => {
                        deletingExecId = e.id;
                        try {
                          await onDeleteExecution(e.id);
                          confirmDeleteExecId = null;
                        } finally {
                          deletingExecId = null;
                        }
                      }}
                      class="rounded bg-fail px-2 py-0.5 font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 {darkFocus}"
                    >
                      {deleting ? '…' : 'Hapus'}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onclick={() => (confirmDeleteExecId = null)}
                      class="rounded px-1.5 py-0.5 text-[#CBD5E1] hover:bg-pine-800 {darkFocus}"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              {/if}
            </li>
          {/each}
          {#if executions.length === 0}
            <li class="px-1 py-1 text-[12px] text-[#94A3B8]">Belum pernah dijalankan.</li>
          {/if}
        </ul>
      </section>
    {/if}
  </div>
</aside>
