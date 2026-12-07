<script lang="ts">
  import type { Edge } from '@xyflow/svelte';
  import {
    CATALOG,
    TONE_CLASSES,
    type CredentialInfo,
    type Decision,
    type Execution,
    type KnowledgeCollectionSummary,
    type RunField,
    type ValidationError,
  } from '../catalog.ts';
  import type { FlowNode } from '../canvas-context.ts';
  import ApprovalForm from './ApprovalForm.svelte';
  import CopyButton from './CopyButton.svelte';
  import ErrorList from './ErrorList.svelte';
  import Icon from './Icon.svelte';
  import ItemsViewer from './ItemsViewer.svelte';
  import ParamField from './ParamField.svelte';
  import RunForm from './RunForm.svelte';
  import StatusBadge from './StatusBadge.svelte';
  import ToolCalls from './ToolCalls.svelte';

  type Props = {
    workflowId: string;
    workflows: { id: string; name: string | null }[];
    collections: KnowledgeCollectionSummary[];
    node: FlowNode | null;
    nodes: FlowNode[];
    edges: Edge[];
    onUpdateNodes: (next: FlowNode[]) => void;
    onUpdateEdges: (next: Edge[]) => void;
    onSelectNode: (id: string | null) => void;
    onFocusNode: (id: string) => void;
    onOpenExecution: (id: string) => void;
    errors: ValidationError[];
    exec: Execution | null;
    credentials: CredentialInfo[];
    runInput: string;
    setRunInput: (v: string) => void;
    mobileOpen: boolean;
    onCloseMobile: () => void;
    onDecide: (d: Decision) => Promise<void>;
    onDeleteExecution?: (id: string) => Promise<void>;
  };

  let {
    workflowId,
    workflows,
    collections,
    node,
    nodes,
    edges,
    onUpdateNodes,
    onUpdateEdges,
    onSelectNode,
    onFocusNode,
    onOpenExecution,
    errors,
    exec,
    credentials,
    runInput,
    setRunInput,
    mobileOpen,
    onCloseMobile,
    onDecide,
    onDeleteExecution,
  }: Props = $props();

  let idDraft = $state<{ for: string; value: string } | null>(null);
  let renameError = $state('');
  let nodeTab = $state<'params' | 'items'>('params');
  let wfTab = $state<'input' | 'output'>('input');
  let confirmDeleteExecId = $state<string | null>(null);
  let deletingExec = $state(false);
  let showRawInput = $state(false);

  const jsonError = $derived.by(() => {
    try {
      JSON.parse(runInput || '{}');
      return '';
    } catch {
      return 'Format JSON belum valid. Pastikan tanda kutip dan kurung kurawal seimbang.';
    }
  });

  const runFields = $derived.by(() => {
    const trigger = nodes.find((n) => n.data.type === 'manualTrigger');
    const f = trigger?.data.params.fields;
    return Array.isArray(f) ? (f as RunField[]).filter((x) => x && typeof x.name === 'string' && x.name.trim() !== '') : [];
  });

  const waitingAt = $derived(
    exec?.status === 'waiting' ? Object.keys(exec.nodes).find((id) => exec.nodes[id].status === 'waiting') : undefined,
  );
  const waitingNodeDef = $derived(waitingAt ? exec?.workflow.nodes.find((n) => n.id === waitingAt) : undefined);
  const waitingChildId = $derived(waitingAt ? exec?.nodes[waitingAt]?.meta?.waitingChildExecutionId : undefined);

  const shellClass = $derived(
    `fixed inset-y-0 right-0 z-30 flex w-[384px] max-w-[92vw] shrink-0 flex-col border-l border-border bg-surface transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
      mobileOpen ? 'translate-x-0 shadow-2xl' : 'translate-x-full'
    }`,
  );

  const spec = $derived(node ? CATALOG[node.data.type] : null);
  const tone = $derived(spec ? TONE_CLASSES[spec.tone] : null);
  const run = $derived(node ? exec?.nodes[node.id] : undefined);
  const outCount = $derived(run?.output ? Object.values(run.output).flat().length : 0);
  const draftNodeId = $derived(node ? (idDraft?.for === node.id ? idDraft.value : node.id) : '');
  const nodeErrors = $derived(node ? errors.filter((e) => e.node === node.id) : []);
  const otherErrors = $derived(node ? errors.filter((e) => e.node !== node.id) : errors);

  function setParam(key: string, value: unknown) {
    if (!node) return;
    const targetId = node.id;
    onUpdateNodes(
      nodes.map((n) => {
        if (n.id !== targetId) return n;
        const params = { ...n.data.params };
        if (value === undefined) delete params[key];
        else params[key] = value;
        if (n.data.type === 'executeWorkflow' && key === 'mode' && value === 'batch') {
          delete params.field;
        }
        return { ...n, data: { ...n.data, params } };
      }),
    );
  }

  function rename() {
    if (!node) return;
    const next = draftNodeId.trim();
    idDraft = null;
    if (next === node.id) {
      renameError = '';
      return;
    }
    if (!/^[\w-]+$/.test(next)) {
      renameError = 'Hanya boleh huruf, angka, garis bawah (_), atau tanda hubung (-)';
      return;
    }
    if (nodes.some((n) => n.id === next)) {
      renameError = `Nama "${next}" sudah dipakai langkah lain`;
      return;
    }
    const oldId = node.id;
    renameError = '';
    onUpdateNodes(nodes.map((n) => (n.id === oldId ? { ...n, id: next } : n)));
    onUpdateEdges(
      edges.map((e) => ({
        ...e,
        source: e.source === oldId ? next : e.source,
        target: e.target === oldId ? next : e.target,
      })),
    );
    onSelectNode(next);
  }

  function removeNode() {
    if (!node) return;
    const targetId = node.id;
    onUpdateNodes(nodes.filter((n) => n.id !== targetId));
    onUpdateEdges(edges.filter((e) => e.source !== targetId && e.target !== targetId));
    onSelectNode(null);
  }
</script>

{#if !node}
  <aside aria-label="Panel Workflow dan Execution" class={shellClass}>
    <div class="flex h-[60px] shrink-0 items-center justify-between border-b border-border px-4">
      <div class="flex items-center gap-2">
        <span class="flex size-7 items-center justify-center rounded-[8px] bg-transit-soft text-transit">
          <Icon icon="lucide:list-checks" class="size-4" />
        </span>
        <h2 class="text-[14px] font-extrabold text-ink">Ringkasan Alur</h2>
        {#if exec}
          <StatusBadge status={exec.status} />
        {/if}
      </div>
      <button
        type="button"
        onclick={onCloseMobile}
        aria-label="Tutup panel kanan"
        class="rounded-[8px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink lg:hidden"
      >
        <Icon icon="lucide:x" class="size-4" />
      </button>
    </div>

    <div class="border-b border-border px-4 py-2.5">
      <div class="grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1">
        <button
          type="button"
          onclick={() => (wfTab = 'input')}
          class="flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all {wfTab ===
          'input'
            ? 'bg-surface text-transit shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:sliders-horizontal" class="size-3.5" />
          Siapkan &amp; Jalankan
        </button>
        <button
          type="button"
          onclick={() => (wfTab = 'output')}
          class="flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all {wfTab ===
          'output'
            ? 'bg-surface text-transit shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:database" class="size-3.5" />
          Hasil Alur
          {#if exec}
            <span class="rounded-full bg-transit-soft px-1.5 font-mono text-[10px] font-bold tabular-nums text-transit">
              {exec.output.length}
            </span>
          {/if}
        </button>
      </div>
    </div>

    <div class="animate-panel-enter flex-1 space-y-4 overflow-y-auto p-4">
      <ErrorList {errors} {onFocusNode} />

      {#if exec?.parentExecutionId}
        <div class="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2.5 text-[12px] text-ink">
          <span class="truncate">
            Bagian dari alur induk <code class="font-mono font-semibold">{exec.parentExecutionId.slice(0, 8)}</code>
          </span>
          <button
            type="button"
            onclick={() => onOpenExecution(exec.parentExecutionId!)}
            class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-strong bg-surface px-2.5 py-0.5 font-bold hover:border-transit hover:text-transit"
          >
            Buka Induk
          </button>
        </div>
      {/if}

      {#if waitingAt}
        {#if waitingNodeDef?.type === 'executeWorkflow' && waitingChildId}
          <div class="flex items-center justify-between gap-2 rounded-[10px] border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-3 text-[12px] text-[#0F766E]">
            <span>
              Sub-alur pada <code class="font-mono font-bold">{waitingAt}</code> sedang menunggu persetujuan Anda.
            </span>
            <button
              type="button"
              onclick={() => onOpenExecution(waitingChildId)}
              class="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#0F766E]/35 bg-white px-2.5 py-1 font-bold hover:bg-[#CCFBF1]"
            >
              <Icon icon="lucide:user-check" class="size-3" /> Buka Approval
            </button>
          </div>
        {:else}
          <div class="flex items-center justify-between gap-2 rounded-[10px] border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-3 text-[12px] text-[#0F766E]">
            <span>
              Alur berhenti sebentar di <code class="font-mono font-bold">{waitingAt}</code> untuk menunggu persetujuan.
            </span>
            <button
              type="button"
              onclick={() => onFocusNode(waitingAt)}
              class="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0F766E] px-3 py-1 font-bold text-white transition-all hover:bg-[#115E59] active:scale-[0.97]"
            >
              <Icon icon="lucide:user-check" class="size-3" /> Putuskan
            </button>
          </div>
        {/if}
      {/if}

      {#if wfTab === 'input'}
        {#if runFields.length > 0}
          <div class="rounded-[12px] border border-border bg-surface-subtle p-3.5">
            <h3 class="mb-2.5 text-[13px] font-bold text-ink">Data Awal untuk Alur Ini</h3>
            <RunForm fields={runFields} {runInput} {setRunInput} />
          </div>
        {:else}
          <div class="rounded-[12px] border border-border bg-surface-subtle p-3.5">
            <div class="flex items-center justify-between gap-2">
              <label for="input-run-json" class="text-[13px] font-bold text-ink">Data Awal (Opsional)</label>
              <button
                type="button"
                onclick={() => (showRawInput = !showRawInput)}
                class="text-[11px] font-semibold text-transit hover:underline"
              >
                {showRawInput ? 'Sembunyikan JSON' : 'Edit JSON'}
              </button>
            </div>
            <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">
              Biarkan <code class="rounded bg-surface px-1 font-mono text-[11px] text-ink">{'{}'}</code> jika alur tidak memerlukan data khusus saat dimulai.
            </p>
            {#if showRawInput || runInput.trim() !== '{}' || Boolean(jsonError)}
              <textarea
                id="input-run-json"
                rows={7}
                value={runInput}
                oninput={(e) => setRunInput(e.currentTarget.value)}
                class="mt-2.5 w-full rounded-[8px] border border-border-strong bg-surface p-2.5 font-mono text-[12px] leading-relaxed text-ink focus:border-transit focus:outline-none focus:ring-2 focus:ring-transit/25"
              ></textarea>
              {#if jsonError}
                <p class="mt-1.5 text-[11px] font-semibold text-fail">{jsonError}</p>
              {:else}
                <small class="mt-1 block text-[11px] text-ink-muted">1 objek menjadi 1 data; daftar array menjadi beberapa data sekaligus.</small>
              {/if}
            {/if}
          </div>
        {/if}

        {#if exec && exec.status !== 'waiting'}
          <div class="space-y-2.5 border-t border-border pt-3.5">
            <div class="flex items-center justify-between">
              <span class="text-[13px] font-bold text-ink">Hasil Terakhir</span>
              <StatusBadge status={exec.status} />
            </div>
            {#if exec.error}
              <p class="rounded-[8px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                {exec.error}
              </p>
            {/if}
            <ItemsViewer label="Output Execution" items={exec.output} />
          </div>
        {/if}

        <div class="space-y-2 border-t border-border pt-3.5">
          <div class="flex items-center justify-between">
            <h3 class="text-[12px] font-bold text-ink">Urutan Langkah di Peta ({nodes.length})</h3>
            <span class="text-[11px] text-ink-muted">Klik untuk sorot</span>
          </div>
          <ul class="space-y-1.5">
            {#each nodes as n, i (n.id)}
              {@const nSpec = CATALOG[n.data.type]}
              {@const nTone = TONE_CLASSES[nSpec.tone]}
              {@const nRun = exec?.nodes[n.id]}
              <li>
                <button
                  type="button"
                  onclick={() => onFocusNode(n.id)}
                  class="flex w-full items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2 text-left transition-all hover:border-transit hover:bg-surface active:scale-[0.99]"
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span class="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white {nTone.header}">
                      {i + 1}
                    </span>
                    <span class="min-w-0">
                      <span class="block truncate text-[12px] font-bold text-ink">{nSpec.friendlyLabel}</span>
                      <span class="block truncate font-mono text-[10px] text-ink-muted">{n.id}</span>
                    </span>
                  </span>
                  {#if nRun}
                    <StatusBadge status={nRun.status} />
                  {:else}
                    <Icon icon="lucide:arrow-right" class="size-3.5 shrink-0 text-ink-muted" />
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {:else if exec}
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] text-ink-muted tabular-nums">
              {new Date(exec.startedAt).toLocaleString('id-ID')}
            </span>
            <div class="flex items-center gap-1.5">
              <StatusBadge status={exec.status} />
              {#if onDeleteExecution && exec.status !== 'running' && confirmDeleteExecId !== exec.id}
                <button
                  type="button"
                  disabled={deletingExec}
                  onclick={async () => {
                    if (exec.status === 'waiting') {
                      confirmDeleteExecId = exec.id;
                      return;
                    }
                    deletingExec = true;
                    try {
                      await onDeleteExecution(exec.id);
                    } finally {
                      deletingExec = false;
                    }
                  }}
                  aria-label="Hapus Execution"
                  title="Hapus riwayat Execution ini"
                  class="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-muted transition-colors hover:border-fail/50 hover:text-fail disabled:opacity-50"
                >
                  <Icon icon="lucide:trash" class="size-3" />
                  Hapus
                </button>
              {/if}
            </div>
          </div>
          {#if onDeleteExecution && exec.status === 'waiting' && confirmDeleteExecId === exec.id}
            <div class="flex items-center justify-between gap-2 rounded-[8px] border border-fail/35 bg-[#FEF2F2] px-3 py-2 text-[11px]">
              <span class="font-semibold text-fail">Hapus execution yang menunggu?</span>
              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={deletingExec}
                  onclick={async () => {
                    deletingExec = true;
                    try {
                      await onDeleteExecution(exec.id);
                      confirmDeleteExecId = null;
                    } finally {
                      deletingExec = false;
                    }
                  }}
                  class="rounded bg-fail px-2 py-0.5 font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
                >
                  {deletingExec ? '…' : 'Hapus'}
                </button>
                <button
                  type="button"
                  disabled={deletingExec}
                  onclick={() => (confirmDeleteExecId = null)}
                  class="rounded px-1.5 py-0.5 font-medium text-ink-muted hover:text-ink"
                >
                  Batal
                </button>
              </div>
            </div>
          {/if}
          {#if exec.error}
            <p class="rounded-[8px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
              {exec.error}
            </p>
          {/if}
          <ItemsViewer label="Output Execution" items={exec.output} />
        </div>
      {:else}
        <div class="rounded-[12px] border border-dashed border-border-strong bg-surface-subtle p-6 text-center">
          <Icon icon="lucide:database" class="mx-auto size-7 text-transit" />
          <p class="mt-2.5 text-[13px] font-bold text-ink">Belum ada hasil dijalankan</p>
          <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">
            Tekan tombol <b class="text-ink">Jalankan</b> di bagian atas atau pilih salah satu riwayat di panel kiri untuk melihat hasilnya.
          </p>
        </div>
      {/if}
    </div>
  </aside>
{:else if spec && tone}
  <aside aria-label="Inspektor Node" class={shellClass}>
    <div class="flex h-[60px] shrink-0 items-center justify-between gap-2 border-b border-border px-4">
      <div class="flex min-w-0 items-center gap-2.5">
        <span class="inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] {tone.header}">
          <Icon icon={spec.icon} class="size-4" />
        </span>
        <div class="min-w-0">
          <h2 class="truncate text-[14px] font-extrabold leading-tight text-ink">{spec.friendlyLabel}</h2>
          <span class="block truncate font-mono text-[11px] text-ink-muted">{node.id} · {spec.label}</span>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onclick={() => {
            onSelectNode(null);
            onCloseMobile();
          }}
          aria-label="Tutup inspektor node"
          class="rounded-[8px] p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
        >
          <Icon icon="lucide:x" class="size-4" />
        </button>
      </div>
    </div>

    <div class="border-b border-border px-4 py-2.5">
      <div class="grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1">
        <button
          type="button"
          onclick={() => (nodeTab = 'params')}
          class="flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all {nodeTab ===
          'params'
            ? 'bg-surface text-transit shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:sliders-horizontal" class="size-3.5" />
          Pengaturan
        </button>
        <button
          type="button"
          onclick={() => (nodeTab = 'items')}
          class="flex items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-[12px] font-bold transition-all {nodeTab ===
          'items'
            ? 'bg-surface text-transit shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:database" class="size-3.5" />
          Data &amp; Hasil
          {#if run}
            <span class="rounded-full bg-transit-soft px-1.5 font-mono text-[10px] font-bold tabular-nums text-transit">
              {run.input.length}→{outCount}
            </span>
          {/if}
        </button>
      </div>
    </div>

    <div class="animate-panel-enter flex-1 space-y-4 overflow-y-auto p-4">
      <div class="flex items-start gap-2.5 rounded-[10px] border border-border bg-surface-subtle p-3">
        <Icon icon="lucide:info" class="mt-0.5 size-4 shrink-0 text-transit" />
        <div class="min-w-0 flex-1 space-y-1.5">
          <p class="text-[12px] leading-relaxed text-ink">{spec.plainHint}</p>
          {#if run}
            <div class="flex items-center gap-2 pt-0.5">
              <StatusBadge status={run.status} />
            </div>
          {/if}
        </div>
      </div>

      {#if node.data.type === 'approval' && run?.status === 'waiting' && exec?.status === 'waiting'}
        {#key `${exec.id}:${node.id}`}
          <ApprovalForm {run} {onDecide} />
        {/key}
      {/if}
      {#if node.data.type === 'executeWorkflow' && run?.status === 'waiting' && exec?.status === 'waiting' && run.meta?.waitingChildExecutionId}
        <div class="flex items-center justify-between gap-2 rounded-[10px] border border-[#99F6E4] bg-[#F0FDFA] p-3 text-[12px] text-[#0F766E]">
          <span>Sub-Workflow sedang menunggu persetujuan.</span>
          <button
            type="button"
            onclick={() => onOpenExecution(run.meta!.waitingChildExecutionId!)}
            class="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0F766E] px-2.5 py-1 font-bold text-white hover:bg-[#115E59]"
          >
            <Icon icon="lucide:user-check" class="size-3.5" /> Buka Approval
          </button>
        </div>
      {/if}
      <ErrorList title="Perlu Diperbaiki di Langkah Ini" errors={nodeErrors} />
      <ErrorList title="Error di Langkah Lain" errors={otherErrors} {onFocusNode} />

      {#if nodeTab === 'params'}
        <label class="block">
          <span class="text-[12px] font-bold text-ink">Nama Unik Langkah (Id Node)</span>
          <input
            value={draftNodeId}
            oninput={(e) => {
              idDraft = { for: node.id, value: e.currentTarget.value };
              renameError = '';
            }}
            onblur={rename}
            class="mt-1.5 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-3 py-2 font-mono text-[12px] text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25"
          />
          {#if renameError}
            <small class="mt-1 block text-[11px] font-semibold text-fail">{renameError}</small>
          {:else}
            <small class="mt-1 block text-[11px] text-ink-muted">Dipakai untuk menandai langkah ini di peta alur.</small>
          {/if}
        </label>

        {#if node.data.type === 'webhookTrigger'}
          <div class="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2.5">
            <div class="min-w-0">
              <div class="text-[11px] font-bold text-ink-muted">Alamat URL Pemicu Webhook</div>
              <code class="block truncate font-mono text-[12px] text-ink">/webhook/{workflowId}</code>
            </div>
            <CopyButton value={`/webhook/${workflowId}`} label="Salin URL webhook" />
          </div>
        {/if}

        {#each spec.fields.filter((f) => {
          if (node.data.type === 'executeWorkflow' && f.key === 'field' && node.data.params.mode !== 'perItem') return false;
          if (node.data.type === 'knowledge') {
            const op = String(node.data.params.operation ?? 'search');
            if (op === 'search' && (f.key === 'docId' || f.key === 'content')) return false;
            if (op === 'upsert' && (f.key === 'query' || f.key === 'topK')) return false;
            if (op === 'delete' && (f.key === 'query' || f.key === 'topK' || f.key === 'content')) return false;
          }
          return true;
        }) as f (`${node.id}:${f.key}`)}
          <ParamField
            field={f}
            value={node.data.params[f.key]}
            {workflowId}
            {workflows}
            {collections}
            {credentials}
            onChange={(v) => setParam(f.key, v)}
          />
        {/each}

        {#if spec.fields.length === 0 && node.data.type !== 'webhookTrigger'}
          <p class="rounded-[10px] border border-dashed border-border-strong bg-surface-subtle px-3.5 py-3 text-[12px] text-ink-muted">
            Langkah ini bekerja otomatis — tidak ada pengaturan tambahan yang perlu diisi.
          </p>
        {/if}

        <div class="border-t border-border pt-3.5">
          <button
            type="button"
            onclick={removeNode}
            class="inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-fail/35 bg-surface px-3 py-2 text-[12px] font-bold text-fail transition-all hover:bg-[#FEF2F2] active:scale-[0.98]"
          >
            <Icon icon="lucide:trash" class="size-3.5" />
            Hapus Langkah Ini
          </button>
        </div>
      {:else if run}
        <div class="space-y-3">
          {#if run.durationMs !== undefined || run.meta?.usage}
            <div class="flex flex-wrap gap-2">
              {#if run.durationMs !== undefined}
                <span class="rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                  Waktu: {run.durationMs} ms
                </span>
              {/if}
              {#if run.meta?.usage}
                <span class="rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                  Token AI: {run.meta.usage.inputTokens} masuk / {run.meta.usage.outputTokens} keluar
                </span>
              {/if}
            </div>
          {/if}
          {#if run.meta?.decision}
            <p class="rounded-[8px] border border-border bg-surface-subtle px-3 py-2 text-[12px] font-semibold text-ink">
              Keputusan: {run.meta.decision.approved.length} disetujui · {run.meta.decision.rejected.length} ditolak
            </p>
          {/if}
          {#if node.data.type === 'agent' && run.meta?.toolCalls}
            <ToolCalls calls={run.meta.toolCalls} {onOpenExecution} />
          {/if}
          {#if node.data.type === 'executeWorkflow' && run.meta?.childExecutions}
            <div class="space-y-1.5">
              <div class="text-[12px] font-bold text-ink">Sub-Alur yang Dipanggil ({run.meta.childExecutions.length})</div>
              {#each run.meta.childExecutions as c (c.executionId)}
                <div class="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-subtle px-3 py-2 text-[11px]">
                  <div class="min-w-0">
                    <div class="truncate font-mono font-semibold text-ink">
                      {c.itemIndex !== undefined ? `Data #${c.itemIndex + 1} · ` : ''}{c.workflowId}
                    </div>
                    <div class="truncate font-mono text-[10px] text-ink-muted">{c.executionId}</div>
                  </div>
                  <div class="flex shrink-0 items-center gap-1.5">
                    <StatusBadge status={c.status} />
                    <button
                      type="button"
                      onclick={() => onOpenExecution(c.executionId)}
                      class="rounded-full border border-border-strong bg-surface px-2.5 py-0.5 font-bold text-ink hover:border-transit hover:text-transit"
                    >
                      Buka
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
          {#if run.error}
            <p class="rounded-[8px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
              {run.error}
            </p>
          {/if}
          <ItemsViewer label="Data Masuk (Input)" items={run.input} />
          {#each Object.entries(run.output ?? {}) as [outputName, outItems] (outputName)}
            {@const friendlyOut = spec.outputLabels?.[outputName] ?? outputName}
            <ItemsViewer label={`Data Keluar (${friendlyOut})`} items={outItems} />
          {/each}
        </div>
      {:else}
        <div class="rounded-[12px] border border-dashed border-border-strong bg-surface-subtle p-6 text-center">
          <Icon icon="lucide:database" class="mx-auto size-7 text-transit" />
          <p class="mt-2.5 text-[13px] font-bold text-ink">Belum ada data pada langkah ini</p>
          <p class="mt-1 text-[12px] leading-relaxed text-ink-muted">
            Klik tombol <b class="text-ink">Jalankan</b> di bagian atas untuk melihat data masuk dan hasil keluar langkah ini.
          </p>
        </div>
      {/if}
    </div>
  </aside>
{/if}
