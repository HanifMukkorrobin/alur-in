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

  const jsonError = $derived.by(() => {
    try {
      JSON.parse(runInput || '{}');
      return '';
    } catch {
      return 'Format JSON belum valid.';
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
    `fixed inset-y-0 right-0 z-30 flex w-[372px] max-w-[92vw] shrink-0 flex-col border-l border-border bg-surface transition-transform duration-200 lg:static lg:translate-x-0 ${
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
      renameError = 'Id hanya boleh huruf, angka, _ dan -';
      return;
    }
    if (nodes.some((n) => n.id === next)) {
      renameError = `Id "${next}" sudah dipakai`;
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
    <div class="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
      <div class="flex items-center gap-2">
        <h2 class="text-[14px] font-bold text-ink">Inspektor Workflow</h2>
        {#if exec}
          <StatusBadge status={exec.status} />
        {/if}
      </div>
      <button
        type="button"
        onclick={onCloseMobile}
        aria-label="Tutup panel kanan"
        class="rounded p-1 text-ink-muted hover:bg-canvas hover:text-ink lg:hidden"
      >
        <Icon icon="lucide:x" class="size-4" />
      </button>
    </div>

    <div class="border-b border-border px-4 py-2.5">
      <div class="grid grid-cols-2 gap-1 rounded-[5px] bg-canvas p-1">
        <button
          type="button"
          onclick={() => (wfTab = 'input')}
          class="flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors {wfTab ===
          'input'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:sliders-horizontal" class="size-3.5" />
          Input Run
        </button>
        <button
          type="button"
          onclick={() => (wfTab = 'output')}
          class="flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors {wfTab ===
          'output'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:database" class="size-3.5" />
          Hasil Execution
          {#if exec}
            <span class="rounded bg-canvas px-1.5 font-mono text-[10px] tabular-nums text-ink-muted">
              {exec.output.length}
            </span>
          {/if}
        </button>
      </div>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto p-4">
      <ErrorList {errors} {onFocusNode} />

      {#if exec?.parentExecutionId}
        <div class="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-subtle px-3 py-2 text-[12px] text-ink">
          <span class="truncate">
            Dipanggil oleh Execution <code class="font-mono font-semibold">{exec.parentExecutionId.slice(0, 8)}</code>
          </span>
          <button
            type="button"
            onclick={() => onOpenExecution(exec.parentExecutionId!)}
            class="inline-flex shrink-0 items-center gap-1 rounded border border-border-strong bg-surface px-2 py-0.5 font-semibold hover:border-pine-700"
          >
            Buka Induk
          </button>
        </div>
      {/if}

      {#if waitingAt}
        {#if waitingNodeDef?.type === 'executeWorkflow' && waitingChildId}
          <div class="flex items-center justify-between gap-2 rounded-[5px] border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2.5 text-[12px] text-[#115E59]">
            <span>
              Menunggu Approval di Sub-Workflow pada <code class="font-mono font-semibold">{waitingAt}</code>.
            </span>
            <button
              type="button"
              onclick={() => onOpenExecution(waitingChildId)}
              class="inline-flex shrink-0 items-center gap-1 rounded border border-[#0D9488]/40 bg-white px-2 py-0.5 font-semibold hover:bg-[#CCFBF1]"
            >
              <Icon icon="lucide:user-check" class="size-3" /> Buka Approval di Sub-Workflow
            </button>
          </div>
        {:else}
          <div class="flex items-center justify-between gap-2 rounded-[5px] border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2.5 text-[12px] text-[#115E59]">
            <span>
              Execution menunggu keputusan di <code class="font-mono font-semibold">{waitingAt}</code>.
            </span>
            <button
              type="button"
              onclick={() => onFocusNode(waitingAt)}
              class="inline-flex shrink-0 items-center gap-1 rounded border border-[#0D9488]/40 bg-white px-2 py-0.5 font-semibold hover:bg-[#CCFBF1]"
            >
              <Icon icon="lucide:user-check" class="size-3" /> Putuskan
            </button>
          </div>
        {/if}
      {/if}

      {#if wfTab === 'input'}
        {#if runFields.length > 0}
          <RunForm fields={runFields} {runInput} {setRunInput} />
        {:else}
          <div>
            <label for="input-run-json" class="block text-[12px] font-semibold text-ink">Input Run (JSON)</label>
            <textarea
              id="input-run-json"
              rows={8}
              value={runInput}
              oninput={(e) => setRunInput(e.currentTarget.value)}
              class="mt-1.5 w-full rounded-[5px] border border-border-strong bg-surface-subtle p-2.5 font-mono text-[12px] leading-relaxed text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30"
            ></textarea>
            {#if jsonError}
              <p class="mt-1 text-[11px] font-medium text-fail">{jsonError}</p>
            {:else}
              <small class="mt-1 block text-[11px] text-ink-muted">Objek menjadi 1 Item; array menjadi banyak Item.</small>
            {/if}
          </div>
        {/if}

        {#if exec && exec.status !== 'waiting'}
          <div class="space-y-2 border-t border-border pt-3">
            <div class="flex items-center justify-between">
              <span class="text-[12px] font-semibold text-ink">Output Terakhir</span>
              <StatusBadge status={exec.status} />
            </div>
            {#if exec.error}
              <p class="rounded-[5px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
                {exec.error}
              </p>
            {/if}
            <ItemsViewer label="Output Execution" items={exec.output} />
          </div>
        {/if}

        <p class="rounded-[5px] border border-dashed border-border-strong bg-surface-subtle px-3 py-2.5 text-[12px] text-ink-muted">
          Klik salah satu Node di kanvas untuk mengubah parameter dan memeriksa Input/Output Item Node tersebut.
        </p>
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
                  class="inline-flex items-center gap-1 rounded border border-border-strong bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-fail/50 hover:text-fail disabled:opacity-50"
                >
                  <Icon icon="lucide:trash" class="size-3" />
                  Hapus
                </button>
              {/if}
            </div>
          </div>
          {#if onDeleteExecution && exec.status === 'waiting' && confirmDeleteExecId === exec.id}
            <div class="flex items-center justify-between gap-2 rounded-[5px] border border-fail/35 bg-[#FEF2F2] px-2.5 py-1.5 text-[11px]">
              <span class="font-medium text-fail">Hapus Execution waiting?</span>
              <div class="flex shrink-0 items-center gap-1">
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
            <p class="rounded-[5px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
              {exec.error}
            </p>
          {/if}
          <ItemsViewer label="Output Execution" items={exec.output} />
        </div>
      {:else}
        <div class="rounded-[6px] border border-dashed border-border-strong bg-surface-subtle p-5 text-center">
          <Icon icon="lucide:database" class="mx-auto size-6 text-ink-muted" />
          <p class="mt-2 text-[13px] font-semibold text-ink">Belum ada Execution</p>
          <p class="mt-1 text-[12px] text-ink-muted">
            Tekan tombol Jalankan di toolbar atau pilih riwayat di sidebar kiri untuk melihat hasil Output.
          </p>
        </div>
      {/if}
    </div>
  </aside>
{:else if spec && tone}
  <aside aria-label="Inspektor Node" class={shellClass}>
    <div class="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
      <div class="flex min-w-0 items-center gap-2">
        <span class="inline-flex size-7 shrink-0 items-center justify-center rounded-[5px] border {tone.badge}">
          <Icon icon={spec.icon} class="size-4" />
        </span>
        <h2 class="truncate text-[14px] font-bold text-ink">{spec.label}</h2>
        <span class="truncate rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-muted">
          {node.id}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        {#if run}
          <StatusBadge status={run.status} />
        {/if}
        <button
          type="button"
          onclick={() => {
            onSelectNode(null);
            onCloseMobile();
          }}
          aria-label="Tutup inspektor node"
          class="rounded p-1 text-ink-muted hover:bg-canvas hover:text-ink"
        >
          <Icon icon="lucide:x" class="size-4" />
        </button>
      </div>
    </div>

    <div class="border-b border-border px-4 py-2.5">
      <div class="grid grid-cols-2 gap-1 rounded-[5px] bg-canvas p-1">
        <button
          type="button"
          onclick={() => (nodeTab = 'params')}
          class="flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors {nodeTab ===
          'params'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:sliders-horizontal" class="size-3.5" />
          Parameter
        </button>
        <button
          type="button"
          onclick={() => (nodeTab = 'items')}
          class="flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[12px] font-semibold transition-colors {nodeTab ===
          'items'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
        >
          <Icon icon="lucide:database" class="size-3.5" />
          Data Item
          {#if run}
            <span class="rounded bg-canvas px-1.5 font-mono text-[10px] tabular-nums text-ink-muted">
              {run.input.length}→{outCount}
            </span>
          {/if}
        </button>
      </div>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto p-4">
      {#if node.data.type === 'approval' && run?.status === 'waiting' && exec?.status === 'waiting'}
        {#key `${exec.id}:${node.id}`}
          <ApprovalForm {run} {onDecide} />
        {/key}
      {/if}
      {#if node.data.type === 'executeWorkflow' && run?.status === 'waiting' && exec?.status === 'waiting' && run.meta?.waitingChildExecutionId}
        <div class="flex items-center justify-between gap-2 rounded-[6px] border border-[#99F6E4] bg-[#F0FDFA] p-3 text-[12px] text-[#115E59]">
          <span>Sub-Workflow sedang menunggu persetujuan.</span>
          <button
            type="button"
            onclick={() => onOpenExecution(run.meta!.waitingChildExecutionId!)}
            class="inline-flex shrink-0 items-center gap-1 rounded border border-[#0D9488]/40 bg-white px-2.5 py-1 font-semibold hover:bg-[#CCFBF1]"
          >
            <Icon icon="lucide:user-check" class="size-3.5" /> Buka Approval di Sub-Workflow
          </button>
        </div>
      {/if}
      <ErrorList title="Error Node" errors={nodeErrors} />
      <ErrorList title="Error Workflow Lainnya" errors={otherErrors} {onFocusNode} />

      {#if nodeTab === 'params'}
        <label class="block">
          <span class="text-[12px] font-semibold text-ink">Id Node</span>
          <input
            value={draftNodeId}
            oninput={(e) => {
              idDraft = { for: node.id, value: e.currentTarget.value };
              renameError = '';
            }}
            onblur={rename}
            class="mt-1 w-full rounded-[5px] border border-border-strong bg-surface-subtle px-2.5 py-1.5 font-mono text-[12px] text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30"
          />
          {#if renameError}
            <small class="mt-1 block text-[11px] font-medium text-fail">{renameError}</small>
          {/if}
        </label>

        {#if node.data.type === 'webhookTrigger'}
          <div class="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-subtle px-3 py-2">
            <div class="min-w-0">
              <div class="text-[11px] font-semibold text-ink-muted">Endpoint Webhook Engine</div>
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
          <p class="rounded-[5px] border border-dashed border-border-strong bg-surface-subtle px-3 py-2.5 text-[12px] text-ink-muted">
            Node ini tidak memiliki parameter tambahan.
          </p>
        {/if}

        <div class="border-t border-border pt-3">
          <button
            type="button"
            onclick={removeNode}
            class="inline-flex w-full items-center justify-center gap-1.5 rounded-[5px] border border-fail/35 bg-surface px-3 py-1.5 text-[12px] font-semibold text-fail transition-colors hover:bg-[#FEF2F2]"
          >
            <Icon icon="lucide:trash" class="size-3.5" />
            Hapus Node
          </button>
        </div>
      {:else if run}
        <div class="space-y-3">
          {#if run.durationMs !== undefined || run.meta?.usage}
            <p class="font-mono text-[11px] text-ink-muted">
              {[
                run.durationMs !== undefined ? `durasi ${run.durationMs} ms` : null,
                run.meta?.usage ? `token ${run.meta.usage.inputTokens}/${run.meta.usage.outputTokens}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          {/if}
          {#if run.meta?.decision}
            <p class="rounded-[5px] border border-border bg-surface-subtle px-3 py-2 font-mono text-[11px] text-ink-muted">
              Diputuskan: {run.meta.decision.approved.length} disetujui · {run.meta.decision.rejected.length} ditolak
            </p>
          {/if}
          {#if node.data.type === 'agent' && run.meta?.toolCalls}
            <ToolCalls calls={run.meta.toolCalls} {onOpenExecution} />
          {/if}
          {#if node.data.type === 'executeWorkflow' && run.meta?.childExecutions}
            <div class="space-y-1.5">
              <div class="text-[12px] font-semibold text-ink">Execution Sub-Workflow ({run.meta.childExecutions.length})</div>
              {#each run.meta.childExecutions as c (c.executionId)}
                <div class="flex items-center justify-between gap-2 rounded-[5px] border border-border bg-surface-subtle px-2.5 py-1.5 text-[11px]">
                  <div class="min-w-0">
                    <div class="truncate font-mono font-semibold text-ink">
                      {c.itemIndex !== undefined ? `Item ${c.itemIndex} · ` : ''}{c.workflowId}
                    </div>
                    <div class="truncate font-mono text-[10px] text-ink-muted">{c.executionId}</div>
                  </div>
                  <div class="flex shrink-0 items-center gap-1.5">
                    <StatusBadge status={c.status} />
                    <button
                      type="button"
                      onclick={() => onOpenExecution(c.executionId)}
                      class="rounded border border-border-strong bg-surface px-2 py-0.5 font-semibold text-ink hover:border-pine-700"
                    >
                      Buka
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
          {#if run.error}
            <p class="rounded-[5px] border border-fail/30 bg-[#FEF2F2] p-2.5 font-mono text-[11px] text-fail whitespace-pre-wrap">
              {run.error}
            </p>
          {/if}
          <ItemsViewer label="Input" items={run.input} />
          {#each Object.entries(run.output ?? {}) as [outputName, outItems] (outputName)}
            <ItemsViewer label={`Output ${outputName}`} items={outItems} />
          {/each}
        </div>
      {:else}
        <div class="rounded-[6px] border border-dashed border-border-strong bg-surface-subtle p-5 text-center">
          <Icon icon="lucide:database" class="mx-auto size-6 text-ink-muted" />
          <p class="mt-2 text-[13px] font-semibold text-ink">Belum ada data Item</p>
          <p class="mt-1 text-[12px] text-ink-muted">
            Jalankan Workflow terlebih dulu untuk melihat daftar Item masuk dan keluar pada Node ini.
          </p>
        </div>
      {/if}
    </div>
  </aside>
{/if}
