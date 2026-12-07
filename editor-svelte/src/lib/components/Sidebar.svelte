<script lang="ts">
  import { CATALOG, CATEGORIES, NODE_TYPES, TONE_CLASSES, type ExecutionSummary, type NodeType } from '../catalog.ts';
  import GuideDialog from './GuideDialog.svelte';
  import Icon from './Icon.svelte';
  import KnowledgeDialog from './KnowledgeDialog.svelte';

  const ID_PATTERN = /^[\w-]+$/;
  const darkFocus = 'focus-visible:outline-2 focus-visible:outline-pine-100 focus-visible:outline-offset-2';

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
    knowledgeCount: number;
    onKnowledgeChanged: () => void;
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
    knowledgeCount,
    onKnowledgeChanged,
  }: Props = $props();

  let creating = $state(false);
  let draftId = $state('');
  let createError = $state('');
  let guideOpen = $state(false);
  let knowledgeOpen = $state(false);
  let createInputEl: HTMLInputElement | undefined = $state();
  let confirmClear = $state(false);
  let clearing = $state(false);
  let confirmDeleteExecId = $state<string | null>(null);
  let deletingExecId = $state<string | null>(null);

  const clearableCount = $derived(executions.filter((e) => e.status === 'success' || e.status === 'failed').length);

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
      createError = 'Id wajib diisi';
      return;
    }
    if (!ID_PATTERN.test(id)) {
      createError = 'Hanya huruf, angka, _ dan -';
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
  class="rail-scroll fixed inset-y-0 left-0 z-30 flex w-[256px] shrink-0 flex-col border-r border-pine-950 bg-pine-900 text-[#ECF2EE] transition-transform duration-200 lg:static lg:translate-x-0 {mobileOpen
    ? 'translate-x-0 shadow-2xl'
    : '-translate-x-full'}"
>
  <div class="flex h-14 shrink-0 items-center justify-between border-b border-white/12 px-4">
    <div class="flex items-center gap-2.5">
      <span class="flex size-7 items-center justify-center rounded-[5px] bg-pine-800 text-pine-100 ring-1 ring-white/15">
        <Icon icon="lucide:workflow" class="size-4" />
      </span>
      <span class="text-[16px] font-bold tracking-tight text-white">alur-in</span>
    </div>
    <div class="flex items-center gap-1.5">
      <span class="rounded border border-white/25 px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider text-pine-100">
        INDEX
      </span>
      <button
        type="button"
        onclick={onCloseMobile}
        aria-label="Tutup menu kiri"
        class="rounded p-1 text-pine-100 hover:bg-pine-800 hover:text-white lg:hidden {darkFocus}"
      >
        <Icon icon="lucide:x" class="size-4" />
      </button>
    </div>
  </div>

  <div class="rail-scroll flex-1 overflow-y-auto px-3.5 py-4">
    <section>
      <div class="mb-2 flex items-center justify-between">
        <h2 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-pine-100">Workflow</h2>
        <button
          type="button"
          onclick={() => {
            creating = !creating;
            createError = '';
          }}
          class="inline-flex items-center gap-1 rounded border border-white/25 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:border-pine-100 hover:bg-pine-800 {darkFocus}"
        >
          <Icon icon={creating ? 'lucide:x' : 'lucide:plus'} class="size-3" />
          {creating ? 'Batal' : 'Baru'}
        </button>
      </div>

      {#if creating}
        <form onsubmit={submitCreate} class="mb-3 rounded-[5px] border border-white/20 bg-pine-950/85 p-2.5">
          <label class="block text-[11px] font-medium text-pine-100">
            Id workflow baru
            <input
              bind:this={createInputEl}
              value={draftId}
              oninput={(e) => {
                draftId = e.currentTarget.value;
                createError = '';
              }}
              placeholder="mis. ringkas-berita"
              class="mt-1 w-full rounded border border-white/30 bg-pine-900 px-2 py-1 font-mono text-[12px] text-white placeholder:text-pine-100/80 focus:outline-2 focus:outline-pine-100 focus:outline-offset-1"
            />
          </label>
          {#if createError}
            <p class="mt-1 text-[11px] text-[#FCA5A5]">{createError}</p>
          {/if}
          <div class="mt-2 flex justify-end gap-1.5">
            <button
              type="submit"
              class="rounded bg-coral px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-coral-hover {darkFocus}"
            >
              Buat Workflow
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
              class="w-full rounded-[5px] px-2.5 py-2 text-left transition-colors {darkFocus} {active
                ? 'bg-pine-800 text-white ring-1 ring-pine-200/40'
                : 'text-[#ECF2EE] hover:bg-pine-800/55 hover:text-white'}"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-[13px] font-medium">{w.name ?? w.id}</span>
                {#if active}
                  <span class="size-2 shrink-0 rounded-full bg-[#E58C6F]"></span>
                {/if}
              </div>
              <div class="mt-0.5 truncate font-mono text-[11px] text-pine-200">{w.id}</div>
            </button>
          </li>
        {/each}
        {#if workflows.length === 0}
          <li class="rounded border border-dashed border-white/20 px-2.5 py-2 text-[12px] text-pine-100">
            {workflowsFailed ? 'Gagal memuat daftar Workflow. Engine tidak terjangkau.' : 'Belum ada Workflow tersimpan.'}
          </li>
        {/if}
      </ul>
    </section>

    {#if workflowId}
      <section class="mt-6 border-t border-white/12 pt-4">
        <h2 class="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-pine-100">Tambah Node</h2>
        {#each CATEGORIES as category (category)}
          <div class="mb-2.5 last:mb-0">
            <h3 class="mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-pine-200">{category}</h3>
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
                  title={spec.label}
                  class="flex items-center gap-1.5 rounded-[5px] border border-white/16 bg-white/[0.07] px-2 py-1.5 text-left text-[12px] font-medium text-[#ECF2EE] transition-colors hover:border-pine-200/60 hover:bg-white/[0.14] {darkFocus}"
                >
                  <span class="size-2 shrink-0 rounded-[2px] {tone.dot}"></span>
                  <Icon icon={spec.icon} class="size-3.5 shrink-0 text-pine-100" />
                  <span class="truncate">{spec.shortLabel}</span>
                </button>
              {/each}
            </div>
          </div>
        {/each}
      </section>

      <section class="mt-6 border-t border-white/12 pt-4">
        <div class="mb-2 flex items-center justify-between gap-2">
          <h2 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-pine-100">Riwayat Execution</h2>
          <div class="flex items-center gap-1.5">
            {#if clearableCount > 0 && !confirmClear}
              <button
                type="button"
                onclick={() => {
                  confirmClear = true;
                  confirmDeleteExecId = null;
                }}
                title="Hapus semua riwayat selesai (success/failed)"
                class="rounded border border-white/25 px-1.5 py-0.5 text-[10px] font-semibold text-pine-100 transition-colors hover:border-[#FCA5A5]/60 hover:bg-pine-800 hover:text-white {darkFocus}"
              >
                Bersihkan
              </button>
            {/if}
            <Icon icon="lucide:clock" class="size-3.5 text-pine-200" />
          </div>
        </div>
        {#if confirmClear}
          <div class="mb-2 flex items-center justify-between gap-2 rounded-[5px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2.5 py-1.5 text-[11px]">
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
                class="rounded px-1.5 py-0.5 text-pine-100 hover:bg-pine-800 {darkFocus}"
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
                  class="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left font-mono text-[11px] tabular-nums transition-colors {darkFocus} {active
                    ? 'bg-pine-800 text-white ring-1 ring-pine-200/40'
                    : 'text-[#ECF2EE] hover:bg-pine-800/55 hover:text-white'}"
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
                        ? 'text-[#86EFAC]'
                        : e.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : e.status === 'waiting'
                            ? 'text-[#5EEAD4]'
                            : 'animate-spin text-pine-100'}"
                    />
                    <span class="truncate">{new Date(e.startedAt).toLocaleTimeString('id-ID')}</span>
                  </span>
                  <span
                    class="shrink-0 text-[10px] font-semibold {e.status === 'success'
                      ? 'text-[#86EFAC]'
                      : e.status === 'failed'
                        ? 'text-[#FCA5A5]'
                        : e.status === 'waiting'
                          ? 'text-[#5EEAD4]'
                          : 'text-pine-100'}"
                  >
                    {e.status}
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
                    class="shrink-0 rounded p-1 text-pine-200 opacity-75 transition-colors hover:bg-pine-800 hover:text-[#FCA5A5] hover:opacity-100 disabled:opacity-40 {darkFocus}"
                  >
                    <Icon icon="lucide:trash" class="size-3.5" />
                  </button>
                {/if}
              </div>
              {#if confirmingWait}
                <div class="flex items-center justify-between gap-2 rounded-[5px] border border-[#FCA5A5]/40 bg-pine-950/90 px-2 py-1 text-[11px]">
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
                      class="rounded px-1.5 py-0.5 text-pine-100 hover:bg-pine-800 {darkFocus}"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              {/if}
            </li>
          {/each}
          {#if executions.length === 0}
            <li class="px-1 py-1 text-[12px] text-pine-100/85">Belum ada Execution.</li>
          {/if}
        </ul>
      </section>
    {/if}
  </div>

  <div class="shrink-0 space-y-2 border-t border-white/12 px-3.5 py-3">
    <button
      type="button"
      onclick={() => (knowledgeOpen = true)}
      aria-haspopup="dialog"
      class="flex w-full items-center justify-between rounded-[5px] border border-white/25 px-2.5 py-1.5 text-[12px] font-semibold text-white transition-colors hover:border-pine-100 hover:bg-pine-800 {darkFocus}"
    >
      <span class="inline-flex items-center gap-2">
        <Icon icon="lucide:database" class="size-3.5" />
        Knowledge
      </span>
      <span class="rounded bg-white/15 px-1.5 font-mono text-[10px] tabular-nums">{knowledgeCount}</span>
    </button>
    <button
      type="button"
      onclick={() => (guideOpen = true)}
      aria-haspopup="dialog"
      class="flex w-full items-center justify-center gap-2 rounded-[5px] border border-white/25 px-2.5 py-1.5 text-[12px] font-semibold text-white transition-colors hover:border-pine-100 hover:bg-pine-800 {darkFocus}"
    >
      <Icon icon="lucide:book-open" class="size-3.5" />
      Panduan
    </button>
  </div>
  <KnowledgeDialog open={knowledgeOpen} onClose={() => (knowledgeOpen = false)} onChanged={onKnowledgeChanged} />
  <GuideDialog open={guideOpen} onClose={() => (guideOpen = false)} />
</aside>
