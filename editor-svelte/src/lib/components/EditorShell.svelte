<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    Background,
    BackgroundVariant,
    Controls,
    SvelteFlow,
    useNodesInitialized,
    useSvelteFlow,
    type Edge,
    type NodeTypes,
  } from '@xyflow/svelte';
  import { api } from '../api.ts';
  import { setCanvasView, type FlowNode } from '../canvas-context.ts';
  import {
    CATALOG,
    workflowShape,
    type CredentialInfo,
    type Decision,
    type Execution,
    type ExecutionSummary,
    type KnowledgeCollectionSummary,
    type NodeType,
    type ValidationError,
    type Workflow,
  } from '../catalog.ts';
  import AlurNode from './AlurNode.svelte';
  import Icon from './Icon.svelte';
  import Panel from './Panel.svelte';
  import Sidebar from './Sidebar.svelte';
  import { applyExecutionEvent, createExecutionSocket, type ExecutionEvent, type ExecutionSocket } from '../ws.ts';

  function fromWorkflow(wf: Workflow): { nodes: FlowNode[]; edges: Edge[] } {
    return {
      nodes: wf.nodes.map((n, i) => ({
        id: n.id,
        type: 'alur',
        position: n.position ?? { x: 80 + i * 240, y: 120 },
        data: { type: n.type, params: n.params },
      })),
      edges: wf.connections.map((c, i) => ({
        id: `e${i}-${c.from}-${c.output}-${c.to}`,
        source: c.from,
        sourceHandle: c.output,
        target: c.to,
      })),
    };
  }

  function toWorkflow(wfName: string, curNodes: FlowNode[], curEdges: Edge[]): Workflow {
    return {
      name: wfName,
      nodes: curNodes.map((n) => ({
        id: n.id,
        type: n.data.type,
        params: n.data.params,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      })),
      connections: curEdges.map((e) => ({ from: e.source, output: e.sourceHandle ?? 'main', to: e.target })),
    };
  }

  const nodeTypes: NodeTypes = { alur: AlurNode as unknown as NodeTypes[string] };

  const execMessage = (e: Execution) =>
    e.status === 'running'
      ? 'Menjalankan…'
      : e.status === 'success'
        ? 'Execution sukses'
        : e.status === 'waiting'
          ? 'Execution menunggu approval'
          : `Execution gagal: ${e.error}`;

  const toSummary = (e: Execution): ExecutionSummary => ({
    id: e.id,
    workflowId: e.workflowId,
    status: e.status,
    startedAt: e.startedAt,
    ...(e.finishedAt !== undefined && { finishedAt: e.finishedAt }),
  });

  const upsertExecutionSummary = (list: ExecutionSummary[], item: ExecutionSummary): ExecutionSummary[] => {
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx === -1) return [item, ...list];
    const next = list.slice();
    next[idx] = item;
    return next;
  };

  const findWaitingApprovalNode = (e: Execution): string | undefined =>
    e.status === 'waiting'
      ? Object.keys(e.nodes).find(
          (nid) => e.nodes[nid].status === 'waiting' && e.workflow.nodes.find((n) => n.id === nid)?.type === 'approval',
        )
      : undefined;

  const { setCenter, getNode, fitView } = useSvelteFlow<FlowNode>();
  const nodesInitialized = useNodesInitialized();

  let workflows = $state<{ id: string; name: string | null }[]>([]);
  let workflowsFailed = $state(false);
  let workflowId = $state<string | null>(null);
  let name = $state('');
  let nodes = $state.raw<FlowNode[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let selectedId = $state<string | null>(null);
  let errors = $state<(ValidationError & { edgeId?: string })[]>([]);
  let exec = $state<Execution | null>(null);
  let executions = $state<ExecutionSummary[]>([]);
  let credentials = $state<CredentialInfo[]>([]);
  let collections = $state<KnowledgeCollectionSummary[]>([]);
  let runInputs = $state<Record<string, string>>({});
  let savedSerialized = $state('');
  let dragging = $state(false);
  let message = $state('');
  let busy = $state(false);
  let confirmDelete = $state(false);
  let leftDrawer = $state(false);
  let rightDrawer = $state(false);
  let ws = $state.raw<ExecutionSocket | null>(null);

  let lastSerialized = '';
  let fittedForId: string | null = null;
  let openSeq = 0;
  let execSeq = 0;
  let initialized = false;
  const eventBuffer = new Map<string, ExecutionEvent[]>();

  const runInput = $derived((workflowId && runInputs[workflowId]) || '{}');
  function setRunInput(v: string) {
    if (workflowId) runInputs = { ...runInputs, [workflowId]: v };
  }

  const errorNodes = $derived(new Set(errors.flatMap((e) => (e.node ? [e.node] : []))));

  setCanvasView({
    get exec() {
      return exec;
    },
    get errorNodes() {
      return errorNodes;
    },
    get workflowId() {
      return workflowId;
    },
  });

  const currentSerialized = $derived.by(() => {
    if (dragging) return lastSerialized;
    const next = JSON.stringify(toWorkflow(name, nodes, edges));
    lastSerialized = next;
    return next;
  });

  const dirty = $derived(workflowId !== null && (dragging || currentSerialized !== savedSerialized));

  const currentCanvasShape = $derived(exec && !dragging ? workflowShape(toWorkflow(name, nodes, edges)) : null);
  const execShapeMismatch = $derived(
    Boolean(exec && currentCanvasShape !== null && workflowShape(exec.workflow) !== currentCanvasShape),
  );

  const selected = $derived(nodes.find((n) => n.id === selectedId) ?? null);
  const runningNodeId = $derived(
    exec?.status === 'running' ? Object.keys(exec.nodes).find((nid) => exec?.nodes[nid].status === 'running') : undefined,
  );
  const isRunning = $derived(busy || exec?.status === 'running');
  const showStatusStrip = $derived(errors.length > 0 || Boolean(message) || Boolean(exec));

  async function refreshWorkflows() {
    const r = await api.listWorkflows();
    if (r.status !== 200 || !Array.isArray(r.data)) {
      workflowsFailed = true;
      message =
        r.status === 0 ? 'Engine tidak terjangkau: gagal memuat daftar Workflow' : `Gagal memuat daftar Workflow (HTTP ${r.status})`;
      return null;
    }
    workflows = r.data;
    workflowsFailed = false;
    return r.data;
  }

  async function refreshExecutions(id: string) {
    const r = await api.listExecutions(id);
    executions = r.status === 200 && Array.isArray(r.data) ? r.data : [];
  }

  async function refreshCredentials(id: string) {
    const r = await api.listCredentials(id);
    credentials = r.status === 200 && Array.isArray(r.data?.credentials) ? r.data.credentials : [];
  }

  async function refreshCollections() {
    const r = await api.listKnowledge();
    collections = r.status === 200 && Array.isArray(r.data) ? r.data : [];
  }

  function show(wf: Workflow, id: string, markSaved: boolean) {
    const flow = fromWorkflow(wf);
    const serialized = JSON.stringify(toWorkflow(wf.name, flow.nodes, flow.edges));
    lastSerialized = serialized;
    savedSerialized = markSaved ? serialized : '';
    fittedForId = null;
    workflowId = id;
    name = wf.name;
    nodes = flow.nodes;
    edges = flow.edges;
    selectedId = null;
    errors = [];
    exec = null;
    message = '';
    confirmDelete = false;
  }

  async function open(id: string) {
    const seq = ++openSeq;
    const r = await api.getWorkflow(id);
    if (seq !== openSeq) return;
    if (r.status !== 200) {
      const detail = (r.data as { error?: string } | undefined)?.error;
      message = r.status === 0 ? 'Engine tidak terjangkau' : `Gagal memuat "${id}"${detail ? `: ${detail}` : ''}`;
      return;
    }
    show(r.data, id, true);
    void refreshExecutions(id);
    void refreshCredentials(id);
  }

  function applyBufferedEvents(initial: Execution): Execution {
    const buffered = eventBuffer.get(initial.id);
    if (!buffered || buffered.length === 0) return initial;
    eventBuffer.delete(initial.id);
    let cur = initial;
    for (const ev of buffered) cur = applyExecutionEvent(cur, ev);
    return cur;
  }

  onMount(() => {
    void refreshCollections();
    void refreshWorkflows().then((list) => {
      if (list && !initialized && list.length > 0) {
        initialized = true;
        void open(list[0].id);
      }
    });

    const socket = createExecutionSocket({
      onOpen: () => {
        const wfId = workflowId;
        if (wfId) void refreshExecutions(wfId);
        const curExec = exec;
        if (curExec && curExec.status === 'running') {
          void api.getExecution(curExec.id).then((r) => {
            if (r.status === 200 && r.data && 'nodes' in r.data && exec?.id === r.data.id) {
              exec = applyBufferedEvents(r.data);
            }
          });
        }
      },
      onEvent: (ev) => {
        const activeWfId = workflowId;
        if (ev.type === 'execution.started' || ev.type === 'execution.updated' || ev.type === 'execution.finished') {
          if (activeWfId && ev.workflowId === activeWfId) {
            executions = upsertExecutionSummary(executions, ev.execution);
          }
        } else if (ev.type === 'execution.deleted') {
          if (activeWfId && ev.workflowId === activeWfId) {
            executions = executions.filter((x) => x.id !== ev.executionId);
          }
          if (exec?.id === ev.executionId) {
            exec = null;
            message = 'Execution dihapus';
          }
          eventBuffer.delete(ev.executionId);
          return;
        } else if (ev.type === 'executions.cleared') {
          const removedSet = new Set(ev.deletedIds);
          if (activeWfId && ev.workflowId === activeWfId) {
            executions = executions.filter((x) => !removedSet.has(x.id));
          }
          if (exec && removedSet.has(exec.id)) {
            exec = null;
          }
          for (const id of ev.deletedIds) eventBuffer.delete(id);
          return;
        }

        if (!('executionId' in ev)) return;
        const curExec = exec;
        if (curExec && curExec.id === ev.executionId) {
          const next = applyExecutionEvent(curExec, ev);
          exec = next;
          if (ev.type === 'execution.updated' && ev.status === 'waiting') {
            const waitNode = findWaitingApprovalNode(next);
            if (waitNode) selectNodeFromPanel(waitNode);
            message = execMessage(next);
          } else if (ev.type === 'execution.finished') {
            message = next.parentExecutionId ? `${execMessage(next)} · Execution induk juga diperbarui` : execMessage(next);
          }
        } else if (
          ev.type === 'node.started' ||
          ev.type === 'node.finished' ||
          ev.type === 'execution.updated' ||
          ev.type === 'execution.finished'
        ) {
          const buf = eventBuffer.get(ev.executionId) ?? [];
          buf.push(ev);
          if (buf.length > 200) buf.shift();
          eventBuffer.set(ev.executionId, buf);
          if (eventBuffer.size > 20) {
            const oldest = eventBuffer.keys().next().value;
            if (oldest) eventBuffer.delete(oldest);
          }
        }
      },
    });
    ws = socket;
    return () => {
      socket.close();
      if (ws === socket) ws = null;
    };
  });

  $effect(() => {
    ws?.setWorkflow(workflowId);
  });

  $effect(() => {
    ws?.setExecution(exec?.id ?? null);
  });

  // Segarkan daftar nama key `.env` saat jendela kembali aktif.
  $effect(() => {
    const id = workflowId;
    if (!id) return;
    const onFocus = () => void refreshCredentials(id);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  // Jalankan fitView sekali saat Workflow pertama kali terbuka & Node selesai diukur.
  $effect(() => {
    const id = workflowId;
    const ready = nodesInitialized.current;
    if (!id || !ready || fittedForId === id) return;
    fittedForId = id;
    const raf = requestAnimationFrame(() => void fitView({ padding: 0.16, maxZoom: 1 }));
    return () => cancelAnimationFrame(raf);
  });

  // Peringatkan sebelum menutup tab jika ada perubahan belum disimpan.
  $effect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  // Sinkronkan kelas CSS edge (`has-error`, `edge-active`, `edge-skipped`) tanpa memicu loop reaktivitas.
  $effect(() => {
    const errEdgeSet = new Set(errors.flatMap((e) => (e.edgeId ? [e.edgeId] : [])));
    const currentExec = exec;
    const currentEdges = untrack(() => edges);
    let changed = false;
    const nextEdges = currentEdges.map((e) => {
      let nextClass: string | undefined = undefined;
      let nextAnimated = false;
      if (errEdgeSet.has(e.id)) {
        nextClass = 'has-error';
        nextAnimated = true;
      } else if (currentExec) {
        const srcRun = currentExec.nodes[e.source];
        const tgtRun = currentExec.nodes[e.target];
        const handle = e.sourceHandle ?? 'main';
        const outItems = srcRun?.output?.[handle] ?? [];
        if (srcRun?.status === 'skipped' || (srcRun?.status === 'success' && outItems.length === 0)) {
          nextClass = 'edge-skipped';
        } else if (srcRun?.status === 'success' && tgtRun?.status === 'running') {
          nextClass = 'edge-running';
          nextAnimated = true;
        } else if (srcRun?.status === 'success') {
          nextClass = 'edge-active';
        }
      }
      if (e.class !== nextClass || Boolean(e.animated) !== nextAnimated) {
        changed = true;
        return { ...e, class: nextClass, animated: nextAnimated };
      }
      return e;
    });
    if (changed) edges = nextEdges;
  });

  function confirmLeave(): boolean {
    return !dirty || window.confirm('Perubahan belum disimpan akan hilang. Lanjutkan?');
  }

  function openWorkflow(id: string) {
    if (confirmLeave()) void open(id);
  }

  function createWorkflow(id: string) {
    if (!confirmLeave()) return;
    ++openSeq;
    show({ name: id, nodes: [{ id: 'mulai', type: 'manualTrigger', params: {} }], connections: [] }, id, false);
    executions = [];
    void refreshCredentials(id);
    message = 'Workflow baru, belum disimpan';
  }

  async function remove() {
    if (!workflowId) return;
    const r = await api.deleteWorkflow(workflowId);
    if (r.status === 0) {
      confirmDelete = false;
      message = 'Engine tidak terjangkau';
      return;
    }
    if (r.status !== 204 && r.status !== 404) {
      confirmDelete = false;
      message = `Gagal menghapus: ${(r.data as { error?: string } | undefined)?.error ?? `HTTP ${r.status}`}`;
      return;
    }
    workflowId = null;
    nodes = [];
    edges = [];
    exec = null;
    executions = [];
    credentials = [];
    savedSerialized = '';
    confirmDelete = false;
    message = '';
    void refreshWorkflows();
  }

  async function save(): Promise<boolean> {
    if (!workflowId) return false;
    const r = await api.saveWorkflow(workflowId, toWorkflow(name, nodes, edges));
    if (r.status === 0) {
      message = 'Engine tidak terjangkau';
      return false;
    }
    if (r.status === 200 && 'nodes' in r.data) {
      const savedWf = r.data;
      const byId = new Map(savedWf.nodes.map((n) => [n.id, n.params]));
      const nextNodes = nodes.map((n) => (byId.has(n.id) ? { ...n, data: { ...n.data, params: byId.get(n.id)! } } : n));
      nodes = nextNodes;
      const serialized = JSON.stringify(toWorkflow(savedWf.name, nextNodes, edges));
      lastSerialized = serialized;
      savedSerialized = serialized;
      errors = [];
      message = 'Tersimpan';
      void refreshWorkflows();
      void refreshCredentials(workflowId);
      return true;
    }
    const errs =
      r.data && typeof r.data === 'object' && 'errors' in r.data && Array.isArray(r.data.errors)
        ? r.data.errors
        : [{ message: (r.data as { error?: string } | undefined)?.error ?? `HTTP ${r.status}` }];
    errors = errs.map((e) => ({ ...e, edgeId: e.connection === undefined ? undefined : edges[e.connection]?.id }));
    message = `Tidak valid: ${errs.length} error`;
    return false;
  }

  async function run() {
    try {
      JSON.parse(runInput || '{}');
    } catch {
      message = 'Input run harus JSON';
      return;
    }
    busy = true;
    try {
      if (!(await save())) return;
      const seq = ++execSeq;
      const useAsync = Boolean(ws?.isConnected());
      message = 'Menjalankan…';
      const r = await api.run(workflowId!, runInput, { async: useAsync });
      if (seq !== execSeq) return;
      if (r.status === 0) {
        message = 'Engine tidak terjangkau';
        return;
      }
      if ((r.status !== 200 && r.status !== 202) || !r.data || !('nodes' in r.data)) {
        message = `Gagal menjalankan: ${r.data && 'error' in r.data ? r.data.error : r.status}`;
        return;
      }
      const next = applyBufferedEvents(r.data);
      exec = next;
      executions = upsertExecutionSummary(executions, toSummary(next));
      message = execMessage(next);
      if (next.status === 'waiting') {
        const waitNode = findWaitingApprovalNode(next);
        if (waitNode) selectNodeFromPanel(waitNode);
      }
      if (next.status !== 'running') void refreshExecutions(workflowId!);
    } finally {
      busy = false;
    }
  }

  async function decide(d: Decision) {
    if (!exec) return;
    const seq = ++execSeq;
    const useAsync = Boolean(ws?.isConnected());
    const r = await api.approve(exec.id, d, { async: useAsync });
    if (seq !== execSeq) return;
    if (r.status === 0) {
      message = 'Engine tidak terjangkau';
      return;
    }
    if ((r.status !== 200 && r.status !== 202) || !r.data || !('nodes' in r.data)) {
      message = `Gagal mengirim keputusan: ${r.data && 'error' in r.data ? r.data.error : r.status}`;
      return;
    }
    const next = applyBufferedEvents(r.data);
    exec = next;
    executions = upsertExecutionSummary(executions, toSummary(next));
    if (next.status === 'running') {
      message = 'Melanjutkan…';
    } else {
      message = next.parentExecutionId ? `${execMessage(next)} · Execution induk juga diperbarui` : execMessage(next);
      void refreshExecutions(next.workflowId);
    }
  }

  async function deleteExecution(id: string) {
    const r = await api.deleteExecution(id);
    if (r.status === 0) {
      message = 'Engine tidak terjangkau';
      return;
    }
    if (r.status !== 204 && r.status !== 404) {
      const detail = (r.data as { error?: string } | undefined)?.error;
      message = `Gagal menghapus Execution${detail ? `: ${detail}` : ` (HTTP ${r.status})`}`;
      return;
    }
    executions = executions.filter((x) => x.id !== id);
    if (exec?.id === id) {
      exec = null;
      message = 'Execution dihapus';
    }
  }

  async function clearExecutions() {
    if (!workflowId) return;
    const r = await api.clearExecutions(workflowId);
    if (r.status === 0) {
      message = 'Engine tidak terjangkau';
      return;
    }
    if (r.status !== 200) {
      message = `Gagal membersihkan riwayat: ${r.data?.error ?? `HTTP ${r.status}`}`;
      return;
    }
    if (exec && (exec.status === 'success' || exec.status === 'failed')) {
      exec = null;
    }
    message = `${r.data.deleted} riwayat Execution dihapus`;
    void refreshExecutions(workflowId);
  }

  async function openExecution(id: string) {
    const seq = ++execSeq;
    const r = await api.getExecution(id);
    if (seq !== execSeq) return;
    if (r.status === 0) {
      message = 'Engine tidak terjangkau';
      return;
    }
    if (r.status === 200 && r.data && 'nodes' in r.data) {
      const targetExec = r.data;
      if (targetExec.workflowId !== workflowId) {
        const wfRes = await api.getWorkflow(targetExec.workflowId);
        if (seq !== execSeq) return;
        if (wfRes.status === 200 && wfRes.data && 'nodes' in wfRes.data) {
          show(wfRes.data, targetExec.workflowId, true);
        } else {
          show(targetExec.workflow, targetExec.workflowId, false);
        }
        void refreshExecutions(targetExec.workflowId);
        void refreshCredentials(targetExec.workflowId);
      }
      exec = targetExec;
      const waitNode = findWaitingApprovalNode(targetExec);
      if (waitNode) selectNodeFromPanel(waitNode);
      message = `Overlay execution ${new Date(targetExec.startedAt).toLocaleTimeString('id-ID')}`;
    } else {
      message = `Gagal memuat Execution (HTTP ${r.status})`;
    }
  }

  function addNode(type: NodeType) {
    let n = 1;
    while (nodes.some((x) => x.id === `${type}-${n}`)) n++;
    const id = `${type}-${n}`;
    nodes = [
      ...nodes.map((x) => ({ ...x, selected: false })),
      {
        id,
        type: 'alur',
        position: { x: 140 + nodes.length * 36, y: 240 + nodes.length * 28 },
        data: { type, params: structuredClone(CATALOG[type].defaults) },
        selected: true,
      },
    ];
    selectedId = id;
  }

  function focusNode(id: string) {
    nodes = nodes.map((n) => ({ ...n, selected: n.id === id }));
    selectedId = id;
    const target = getNode(id);
    if (target) {
      void setCenter(target.position.x + 110, target.position.y + 45, { zoom: 1, duration: 220 });
    }
  }

  function selectNodeFromPanel(id: string | null) {
    nodes = nodes.map((n) => ({ ...n, selected: n.id === id }));
    selectedId = id;
  }
</script>

<div class="relative flex h-screen w-screen overflow-hidden bg-canvas text-ink">
  {#if leftDrawer || rightDrawer}
    <button
      type="button"
      aria-label="Tutup panel samping"
      onclick={() => {
        leftDrawer = false;
        rightDrawer = false;
      }}
      class="fixed inset-0 z-20 bg-pine-950/35 lg:hidden"
    ></button>
  {/if}

  <Sidebar
    {workflows}
    {workflowsFailed}
    {workflowId}
    {executions}
    activeExecId={exec?.id ?? null}
    mobileOpen={leftDrawer}
    onCloseMobile={() => (leftDrawer = false)}
    onOpenWorkflow={openWorkflow}
    onCreateWorkflow={createWorkflow}
    onAddNode={addNode}
    onOpenExecution={openExecution}
    onDeleteExecution={deleteExecution}
    onClearExecutions={clearExecutions}
    knowledgeCount={collections.length}
    onKnowledgeChanged={() => void refreshCollections()}
  />

  <main class="flex min-w-0 flex-1 flex-col">
    {#if workflowId}
      <header class="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-2.5 sm:gap-3 sm:px-4">
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onclick={() => (leftDrawer = true)}
            aria-label="Buka daftar Workflow"
            class="rounded-[5px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
          >
            <Icon icon="lucide:panel-left" class="size-4" />
          </button>

          <input
            class="min-w-0 max-w-[240px] flex-1 rounded-[5px] border border-border bg-surface-subtle px-2.5 py-1 text-[14px] font-semibold text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30"
            value={name}
            oninput={(e) => (name = e.currentTarget.value)}
            aria-label="Nama workflow"
          />

          <span class="hidden rounded border border-border bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-muted sm:inline-block">
            {workflowId}
          </span>
        </div>

        <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {#if confirmDelete}
            <div class="flex items-center gap-1 rounded-[5px] border border-fail/35 bg-[#FEF2F2] px-1.5 py-1">
              <button
                type="button"
                onclick={remove}
                disabled={busy}
                class="rounded bg-fail px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C]"
              >
                Yakin hapus?
              </button>
              <button
                type="button"
                onclick={() => (confirmDelete = false)}
                class="rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink"
              >
                Batal
              </button>
            </div>
          {:else}
            <button
              type="button"
              onclick={() => (confirmDelete = true)}
              disabled={busy}
              aria-label="Hapus"
              class="inline-flex items-center gap-1.5 rounded-[5px] border border-border-strong bg-surface px-2 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-fail/50 hover:text-fail sm:px-2.5"
            >
              <Icon icon="lucide:trash" class="size-3.5" />
              <span class="hidden sm:inline">Hapus</span>
            </button>
          {/if}

          <button
            type="button"
            onclick={save}
            disabled={busy}
            aria-label={dirty ? 'Simpan (ada perubahan)' : 'Simpan'}
            class="inline-flex items-center gap-1.5 rounded-[5px] border border-border-strong bg-surface px-2.5 py-1.5 text-[13px] font-semibold text-ink transition-colors hover:border-pine-800 hover:bg-surface-subtle disabled:opacity-50 sm:px-3"
          >
            <Icon icon="lucide:save" class="size-3.5" />
            <span class="hidden sm:inline">Simpan</span>
            {#if dirty}
              <span class="size-1.5 rounded-full bg-coral"></span>
            {/if}
          </button>

          <button
            id="btn-run-workflow"
            type="button"
            onclick={run}
            disabled={isRunning}
            class="inline-flex items-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[13px] font-semibold text-white shadow-xs transition-colors hover:bg-coral-hover disabled:opacity-60 sm:px-3.5"
          >
            <Icon icon={isRunning ? 'lucide:loader-circle' : 'lucide:play'} class="size-3.5 {isRunning ? 'animate-spin' : ''}" />
            {isRunning ? 'Menjalankan…' : 'Jalankan'}
          </button>

          <button
            type="button"
            onclick={() => (rightDrawer = true)}
            aria-label="Buka panel inspektor"
            class="rounded-[5px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
          >
            <Icon icon="lucide:panel-right" class="size-4" />
          </button>
        </div>
      </header>

      {#if showStatusStrip}
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-subtle px-3 py-1.5 text-[12px] transition-opacity duration-200 ease-out sm:px-4">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            {#if errors.length > 0}
              <span class="inline-flex items-center gap-1.5 rounded border border-fail/35 bg-[#FEF2F2] px-2 py-0.5 font-medium text-fail">
                <Icon icon="lucide:circle-exclamation-point" class="size-3.5 shrink-0" />
                <span>Tidak valid: {errors.length} error</span>
              </span>
            {/if}
            {#if execShapeMismatch}
              <span class="inline-flex items-center gap-1.5 rounded border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 font-medium text-[#92400E]">
                <Icon icon="lucide:triangle-alert" class="size-3.5 shrink-0" />
                <span>Execution memakai versi Workflow berbeda</span>
              </span>
            {/if}
            {#if exec}
              <span
                class="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors duration-200 ease-out {exec.status ===
                'running'
                  ? 'border-[#FED7AA] bg-[#FFEDD5] text-[#9A3412]'
                  : exec.status === 'success'
                    ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#166534]'
                    : exec.status === 'failed'
                      ? 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B]'
                      : exec.status === 'waiting'
                        ? 'border-[#99F6E4] bg-[#CCFBF1] text-[#115E59]'
                        : 'border-border bg-canvas text-ink-muted'}"
              >
                {#if exec.status === 'running'}
                  <Icon icon="lucide:loader-circle" class="size-3 animate-spin" />
                {/if}
                Execution: {exec.status}
                {runningNodeId ? ` (${runningNodeId})` : ` · ${exec.output.length} item`}
                <button
                  type="button"
                  onclick={() => {
                    exec = null;
                    if (errors.length === 0) message = '';
                  }}
                  aria-label="Tutup overlay Execution"
                  class="ml-0.5 rounded p-0.5 hover:bg-black/10"
                >
                  <Icon icon="lucide:x" class="size-3" />
                </button>
              </span>
            {/if}
            {#if message && errors.length === 0}
              <span class="truncate font-medium text-ink-muted">{message}</span>
            {/if}
          </div>
        </div>
      {/if}

      <div class="relative flex-1 min-h-0">
        <SvelteFlow
          bind:nodes
          bind:edges
          {nodeTypes}
          onbeforeconnect={(c) => ({ ...c, id: `e-${crypto.randomUUID()}` })}
          onnodedragstart={() => (dragging = true)}
          onnodedragstop={() => (dragging = false)}
          onselectionchange={({ nodes: sel }) => {
            selectedId = sel.length === 1 ? sel[0].id : null;
          }}
          colorMode="light"
          minZoom={0.25}
          fitView
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} patternColor="#C8CEC3" />
          <Controls showLock={false} />
        </SvelteFlow>

        <div class="pointer-events-none absolute bottom-3 left-14 hidden items-center gap-3 rounded-[5px] border border-border bg-surface/95 px-3 py-1.5 font-mono text-[11px] text-ink-muted shadow-xs sm:flex">
          <span class="tabular-nums">
            {nodes.length} Node · {edges.length} Connection
          </span>
          {#if exec}
            <span class="flex items-center gap-2.5 border-l border-border pl-3">
              <span class="inline-flex items-center gap-1 text-ok">
                <span class="inline-block h-0.5 w-3 bg-ok"></span> Aktif
              </span>
              <span class="inline-flex items-center gap-1 text-[#475569]">
                <span class="inline-block h-0.5 w-3 border-t-2 border-dashed border-[#475569]"></span> Skipped
              </span>
            </span>
          {/if}
        </div>
      </div>
    {:else}
      <div class="flex flex-1 flex-col items-center justify-center p-6 text-center">
        <header class="absolute inset-x-0 top-0 flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
          <button
            type="button"
            onclick={() => (leftDrawer = true)}
            aria-label="Buka daftar Workflow"
            class="inline-flex items-center gap-1.5 rounded-[5px] border border-border-strong px-2.5 py-1 text-[13px] font-medium text-ink"
          >
            <Icon icon="lucide:panel-left" class="size-4" />
            Workflow
          </button>
        </header>
        <div class="max-w-sm rounded-[8px] border border-border bg-surface p-6 shadow-xs">
          <Icon icon="lucide:workflow" class="mx-auto size-8 text-pine-900" />
          <h1 class="mt-3 text-[16px] font-bold text-ink">Belum ada Workflow aktif</h1>
          <p class="mt-1 text-[13px] text-ink-muted">
            Pilih Workflow di sidebar kiri, atau buat Workflow baru untuk mulai merakit Node dan menguji Execution.
          </p>
          {#if message}
            <p role="status" class="mt-3 text-[13px] font-medium text-ink">{message}</p>
          {/if}
        </div>
      </div>
    {/if}
  </main>

  {#if workflowId}
    <Panel
      {workflowId}
      {workflows}
      {collections}
      node={selected}
      {nodes}
      {edges}
      onUpdateNodes={(next) => (nodes = next)}
      onUpdateEdges={(next) => (edges = next)}
      onSelectNode={selectNodeFromPanel}
      onFocusNode={focusNode}
      onOpenExecution={openExecution}
      {errors}
      {exec}
      {credentials}
      {runInput}
      {setRunInput}
      mobileOpen={rightDrawer}
      onCloseMobile={() => (rightDrawer = false)}
      onDecide={decide}
      onDeleteExecution={deleteExecution}
    />
  {/if}
</div>
