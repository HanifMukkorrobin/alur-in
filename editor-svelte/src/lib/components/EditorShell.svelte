<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    Controls,
    SvelteFlow,
    useNodesInitialized,
    useSvelteFlow,
    type Edge,
    type EdgeTypes,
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
  import AlurEdge from './AlurEdge.svelte';
  import AlurNode from './AlurNode.svelte';
  import GuideDialog from './GuideDialog.svelte';
  import Icon from './Icon.svelte';
  import KnowledgeDialog from './KnowledgeDialog.svelte';
  import Panel from './Panel.svelte';
  import Sidebar from './Sidebar.svelte';
  import { applyExecutionEvent, createExecutionSocket, type ExecutionEvent, type ExecutionSocket } from '../ws.ts';

  function fromWorkflow(wf: Workflow): { nodes: FlowNode[]; edges: Edge[] } {
    return {
      nodes: wf.nodes.map((n, i) => ({
        id: n.id,
        type: 'alur',
        position: n.position ?? { x: 80 + i * 260, y: 140 },
        data: { type: n.type, params: n.params },
      })),
      edges: wf.connections.map((c, i) => ({
        id: `e${i}-${c.from}-${c.output}-${c.to}`,
        type: 'alur',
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
  const edgeTypes: EdgeTypes = { alur: AlurEdge as unknown as EdgeTypes[string] };

  const execMessage = (e: Execution) =>
    e.status === 'running'
      ? 'Alur sedang berjalan…'
      : e.status === 'success'
        ? 'Alur selesai dijalankan dengan sukses'
        : e.status === 'waiting'
          ? 'Alur berhenti sebentar menunggu persetujuan Anda'
          : `Alur terhenti karena kendala: ${e.error}`;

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
  let guideOpen = $state(false);
  let knowledgeOpen = $state(false);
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
  const stepIndexMap = $derived(new Map(nodes.map((n, i) => [n.id, i + 1])));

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
    get stepIndexMap() {
      return stepIndexMap;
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
  const waitingNodeId = $derived(exec ? findWaitingApprovalNode(exec) : undefined);
  const isRunning = $derived(busy || exec?.status === 'running');
  const showStatusStrip = $derived(errors.length > 0 || Boolean(message) || Boolean(exec));

  async function refreshWorkflows() {
    const r = await api.listWorkflows();
    if (r.status !== 200 || !Array.isArray(r.data)) {
      workflowsFailed = true;
      message =
        r.status === 0 ? 'Server engine belum aktif: gagal memuat daftar Workflow' : `Gagal memuat daftar Workflow (HTTP ${r.status})`;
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
            message = 'Riwayat execution dihapus';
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
            message = next.parentExecutionId ? `${execMessage(next)} · Alur induk ikut diperbarui` : execMessage(next);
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

  $effect(() => {
    const id = workflowId;
    if (!id) return;
    const onFocus = () => void refreshCredentials(id);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  $effect(() => {
    const id = workflowId;
    const ready = nodesInitialized.current;
    if (!id || !ready || fittedForId === id) return;
    fittedForId = id;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const xs = nodes.map((n) => n.position.x);
        const spanX = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
        const triggerNode = nodes.find((n) => CATALOG[n.data.type].trigger) ?? nodes[0];
        if (spanX > 950 && triggerNode) {
          const isMobile = window.innerWidth < 640;
          void setCenter(
            triggerNode.position.x + (isMobile ? 155 : 350),
            triggerNode.position.y + 40,
            { zoom: isMobile ? 0.68 : 0.78, duration: 0 },
          );
        } else {
          void fitView({ padding: 0.2, maxZoom: 1 });
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  });

  $effect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  // Sinkronkan kelas CSS edge (`has-error`, `edge-active`, `edge-running`, `edge-skipped`) tanpa loop reaktivitas.
  $effect(() => {
    const errEdgeSet = new Set(errors.flatMap((e) => (e.edgeId ? [e.edgeId] : [])));
    const currentExec = exec;
    const currentEdges = untrack(() => edges);
    let changed = false;
    const nextEdges = currentEdges.map((e) => {
      let nextClass: string | undefined = undefined;
      let nextAnimated = false;
      let nextRunning = false;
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
          nextRunning = true;
        } else if (srcRun?.status === 'success') {
          nextClass = 'edge-active';
        }
      }
      const prevRunning = Boolean((e.data as { running?: boolean } | undefined)?.running);
      if (e.class !== nextClass || Boolean(e.animated) !== nextAnimated || prevRunning !== nextRunning || e.type !== 'alur') {
        changed = true;
        return { ...e, type: 'alur', class: nextClass, animated: nextAnimated, data: { ...e.data, running: nextRunning } };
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
    message = 'Alur baru dibuat (belum disimpan)';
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
      message = 'Perubahan tersimpan';
      void refreshWorkflows();
      void refreshCredentials(workflowId);
      return true;
    }
    const errs =
      r.data && typeof r.data === 'object' && 'errors' in r.data && Array.isArray(r.data.errors)
        ? r.data.errors
        : [{ message: (r.data as { error?: string } | undefined)?.error ?? `HTTP ${r.status}` }];
    errors = errs.map((e) => ({ ...e, edgeId: e.connection === undefined ? undefined : edges[e.connection]?.id }));
    message = `Ada ${errs.length} bagian yang perlu diperbaiki sebelum dijalankan`;
    return false;
  }

  async function run() {
    try {
      JSON.parse(runInput || '{}');
    } catch {
      message = 'Format Input Run harus JSON yang valid';
      return;
    }
    busy = true;
    try {
      if (!(await save())) return;
      const seq = ++execSeq;
      const useAsync = Boolean(ws?.isConnected());
      message = 'Memulai alur…';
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
      message = 'Melanjutkan alur…';
    } else {
      message = next.parentExecutionId ? `${execMessage(next)} · Alur induk ikut diperbarui` : execMessage(next);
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
      message = `Gagal menghapus riwayat${detail ? `: ${detail}` : ` (HTTP ${r.status})`}`;
      return;
    }
    executions = executions.filter((x) => x.id !== id);
    if (exec?.id === id) {
      exec = null;
      message = 'Riwayat execution dihapus';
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
    message = `${r.data.deleted} riwayat berhasil dihapus`;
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
      message = `Menampilkan hasil riwayat pukul ${new Date(targetExec.startedAt).toLocaleTimeString('id-ID')}`;
    } else {
      message = `Gagal memuat Execution (HTTP ${r.status})`;
    }
  }

  function addNode(type: NodeType) {
    let n = 1;
    while (nodes.some((x) => x.id === `${type}-${n}`)) n++;
    const id = `${type}-${n}`;
    const lastNode = nodes[nodes.length - 1];
    const nextPos = lastNode
      ? { x: Math.round(lastNode.position.x + 280), y: Math.round(lastNode.position.y) }
      : { x: 140, y: 200 };
    nodes = [
      ...nodes.map((x) => ({ ...x, selected: false })),
      {
        id,
        type: 'alur',
        position: nextPos,
        data: { type, params: structuredClone(CATALOG[type].defaults) },
        selected: true,
      },
    ];
    selectedId = id;
    requestAnimationFrame(() => {
      void setCenter(nextPos.x + 120, nextPos.y + 60, { zoom: 1, duration: 240 });
    });
  }

  function focusNode(id: string) {
    nodes = nodes.map((n) => ({ ...n, selected: n.id === id }));
    selectedId = id;
    const target = getNode(id);
    if (target) {
      void setCenter(target.position.x + 120, target.position.y + 60, { zoom: 1, duration: 240 });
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
      class="fixed inset-0 z-20 bg-pine-950/40 backdrop-blur-[1px] transition-opacity lg:hidden"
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
  />

  <main class="flex min-w-0 flex-1 flex-col">
    {#if workflowId}
      <header class="flex h-[60px] shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 sm:gap-3 sm:px-5">
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onclick={() => (leftDrawer = true)}
            aria-label="Buka daftar Workflow"
            class="rounded-[8px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
          >
            <Icon icon="lucide:panel-left" class="size-4" />
          </button>

          <input
            class="min-w-[140px] max-w-[260px] flex-1 rounded-[8px] border border-border bg-surface-subtle px-3 py-1.5 text-[14px] font-bold text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25 sm:min-w-[215px]"
            value={name}
            oninput={(e) => (name = e.currentTarget.value)}
            aria-label="Nama workflow"
          />

          <button
            type="button"
            onclick={() => {
              if (waitingNodeId) focusNode(waitingNodeId);
              else if (errors[0]?.node) focusNode(errors[0].node);
              else rightDrawer = true;
            }}
            class="hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors xl:inline-flex {errors.length > 0
              ? 'border-fail/35 bg-[#FEF2F2] text-fail'
              : exec?.status === 'running'
                ? 'border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]'
                : exec?.status === 'waiting'
                  ? 'border-[#99F6E4] bg-[#CCFBF1] text-[#0F766E]'
                  : exec?.status === 'success'
                    ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#15803D]'
                    : exec?.status === 'failed'
                      ? 'border-[#FECACA] bg-[#FEE2E2] text-[#B91C1C]'
                      : dirty
                        ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]'
                        : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'}"
          >
            <span
              class="size-2 rounded-full {errors.length > 0 || exec?.status === 'failed'
                ? 'bg-fail'
                : exec?.status === 'running'
                  ? 'bg-transit'
                  : exec?.status === 'waiting'
                    ? 'bg-[#0F766E]'
                    : dirty
                      ? 'bg-[#D97706]'
                      : 'bg-[#16A34A]'}"
            ></span>
            <span>
              {errors.length > 0
                ? `${errors.length} Error`
                : exec?.status === 'running'
                  ? 'Berjalan…'
                  : exec?.status === 'waiting'
                    ? 'Persetujuan'
                    : exec?.status === 'success'
                      ? `Selesai (${exec.output.length})`
                      : exec?.status === 'failed'
                        ? 'Terhenti'
                        : dirty
                          ? 'Belum Disimpan'
                          : 'Siap'}
            </span>
          </button>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onclick={() => (knowledgeOpen = true)}
            aria-haspopup="dialog"
            title="Kelola Dokumen Knowledge"
            class="hidden items-center gap-1.5 rounded-full border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] font-bold text-ink transition-all hover:border-transit hover:text-transit active:scale-[0.98] md:inline-flex"
          >
            <Icon icon="lucide:database" class="size-3.5 text-[#047857]" />
            <span>Knowledge</span>
            <span class="rounded-full bg-surface-subtle px-1.5 font-mono text-[10px] text-ink-muted">{collections.length}</span>
          </button>

          <button
            type="button"
            onclick={() => (guideOpen = true)}
            aria-haspopup="dialog"
            title="Panduan Penggunaan"
            class="hidden items-center gap-1.5 rounded-full border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] font-bold text-ink transition-all hover:border-transit hover:text-transit active:scale-[0.98] sm:inline-flex"
          >
            <Icon icon="lucide:book-open" class="size-3.5 text-transit" />
            <span>Panduan</span>
          </button>

          {#if confirmDelete}
            <div class="animate-panel-enter flex items-center gap-1.5 rounded-full border border-fail/35 bg-[#FEF2F2] px-2.5 py-1">
              <button
                type="button"
                onclick={remove}
                disabled={busy}
                class="rounded-full bg-fail px-2.5 py-0.5 text-[11px] font-bold text-white hover:bg-[#B91C1C]"
              >
                Yakin hapus?
              </button>
              <button
                type="button"
                onclick={() => (confirmDelete = false)}
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-ink"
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
              title="Hapus alur ini"
              class="inline-flex items-center justify-center rounded-full border border-border-strong bg-surface p-2 text-ink-muted transition-all hover:border-fail/50 hover:text-fail active:scale-[0.98]"
            >
              <Icon icon="lucide:trash" class="size-3.5" />
            </button>
          {/if}

          <button
            type="button"
            onclick={save}
            disabled={busy}
            aria-label={dirty ? 'Simpan (ada perubahan)' : 'Simpan'}
            class="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-[13px] font-bold text-ink transition-all hover:border-transit hover:text-transit active:scale-[0.98] disabled:opacity-50 sm:px-3.5"
          >
            <Icon icon="lucide:save" class="size-3.5" />
            <span class="hidden sm:inline">Simpan</span>
            {#if dirty}
              <span class="size-2 rounded-full bg-[#D97706]"></span>
            {/if}
          </button>

          <button
            id="btn-run-workflow"
            type="button"
            onclick={run}
            disabled={isRunning}
            class="inline-flex items-center gap-1.5 rounded-full bg-transit px-3.5 py-1.5 text-[13px] font-bold text-white shadow-[0_2px_8px_rgba(2,132,199,0.28)] transition-all hover:bg-transit-hover active:scale-[0.98] disabled:opacity-60 sm:px-4"
          >
            <Icon icon={isRunning ? 'lucide:loader-circle' : 'lucide:play'} class="size-3.5 {isRunning ? 'animate-spin' : ''}" />
            {isRunning ? 'Menjalankan…' : 'Jalankan'}
          </button>

          <button
            type="button"
            onclick={() => (rightDrawer = true)}
            aria-label="Buka panel inspektor"
            class="rounded-[8px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
          >
            <Icon icon="lucide:panel-right" class="size-4" />
          </button>
        </div>
      </header>

      {#if showStatusStrip}
        <div class="animate-panel-enter flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-subtle px-3 py-2 text-[12px] sm:px-5">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            {#if errors.length > 0}
              <span class="inline-flex items-center gap-1.5 rounded-full border border-fail/35 bg-[#FEF2F2] px-3 py-0.5 font-bold text-fail">
                <Icon icon="lucide:circle-exclamation-point" class="size-3.5 shrink-0" />
                <span>{errors.length} bagian perlu diperbaiki</span>
              </span>
            {/if}
            {#if execShapeMismatch}
              <span class="inline-flex items-center gap-1.5 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-3 py-0.5 font-bold text-[#92400E]">
                <Icon icon="lucide:triangle-alert" class="size-3.5 shrink-0" />
                <span>Hasil ini memakai versi alur sebelumnya</span>
              </span>
            {/if}
            {#if exec}
              <span
                class="inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px] font-bold tabular-nums transition-colors duration-200 {exec.status ===
                'running'
                  ? 'border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]'
                  : exec.status === 'success'
                    ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#15803D]'
                    : exec.status === 'failed'
                      ? 'border-[#FECACA] bg-[#FEE2E2] text-[#B91C1C]'
                      : exec.status === 'waiting'
                        ? 'border-[#99F6E4] bg-[#CCFBF1] text-[#0F766E]'
                        : 'border-border bg-canvas text-ink-muted'}"
              >
                {#if exec.status === 'running'}
                  <Icon icon="lucide:loader-circle" class="size-3 animate-spin" />
                  <span>Berjalan{runningNodeId ? ` · langkah ${runningNodeId}` : '…'}</span>
                {:else if exec.status === 'success'}
                  <Icon icon="lucide:circle-check" class="size-3" />
                  <span>Selesai · {exec.output.length} hasil</span>
                {:else if exec.status === 'failed'}
                  <Icon icon="lucide:circle-x" class="size-3" />
                  <span>Gagal</span>
                {:else if exec.status === 'waiting'}
                  <Icon icon="lucide:user-check" class="size-3" />
                  <span>Menunggu Persetujuan</span>
                {/if}
                <button
                  type="button"
                  onclick={() => {
                    exec = null;
                    if (errors.length === 0) message = '';
                  }}
                  aria-label="Tutup overlay Execution"
                  class="ml-0.5 rounded-full p-0.5 hover:bg-black/10"
                >
                  <Icon icon="lucide:x" class="size-3" />
                </button>
              </span>
            {/if}
            {#if waitingNodeId}
              <button
                type="button"
                onclick={() => focusNode(waitingNodeId)}
                class="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3 py-0.5 text-[11px] font-bold text-white transition-all hover:bg-[#115E59] active:scale-[0.97]"
              >
                Putuskan Sekarang
                <Icon icon="lucide:arrow-right" class="size-3" />
              </button>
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
          {edgeTypes}
          defaultEdgeOptions={{ type: 'alur' }}
          onbeforeconnect={(c) => ({ ...c, type: 'alur', id: `e-${crypto.randomUUID()}` })}
          onnodedragstart={() => (dragging = true)}
          onnodedragstop={() => (dragging = false)}
          onselectionchange={({ nodes: sel }) => {
            selectedId = sel.length === 1 ? sel[0].id : null;
          }}
          colorMode="light"
          minZoom={0.2}
          fitView
          fitViewOptions={{ padding: 0.2, minZoom: 0.65, maxZoom: 1 }}
        >
          <Controls showLock={false} />
        </SvelteFlow>

        {#if nodes.length <= 1}
          <div class="animate-panel-enter pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center px-4">
            <div class="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full border border-[#BAE6FD] bg-surface/95 px-4 py-2 text-[12px] shadow-sm">
              <Icon icon="lucide:sparkles" class="size-4 text-transit" />
              <span class="font-semibold text-ink">
                Tips: Tambah langkah dari menu kiri, tarik garis dari titik kanan kartu ke kartu berikutnya, lalu klik <b>Jalankan</b>.
              </span>
            </div>
          </div>
        {/if}

        <div class="absolute bottom-3 left-14 z-10 flex items-center gap-2 rounded-full border border-border bg-surface/95 px-3 py-1.5 text-[11px] font-semibold text-ink-muted shadow-sm sm:gap-2.5 sm:px-3.5">
          <span class="font-mono tabular-nums">
            {nodes.length} Langkah<span class="hidden sm:inline"> · {edges.length} Jalur</span>
          </span>
          {#if exec}
            <span class="hidden items-center gap-2.5 border-l border-border pl-2.5 sm:flex">
              <span class="inline-flex items-center gap-1 text-ok">
                <span class="inline-block h-0.5 w-3 rounded bg-[#16A34A]"></span> Dilewati Data
              </span>
              <span class="inline-flex items-center gap-1 text-[#64748B]">
                <span class="inline-block h-0.5 w-3 border-t-2 border-dashed border-[#94A3B8]"></span> Tidak Terpakai
              </span>
            </span>
          {/if}
          <button
            type="button"
            onclick={() => void fitView({ padding: 0.16, minZoom: 0.2, maxZoom: 1, duration: 260 })}
            class="inline-flex items-center gap-1 border-l border-border pl-2 font-bold text-transit transition-colors hover:text-transit-hover sm:pl-2.5"
          >
            <Icon icon="lucide:maximize-2" class="size-3" />
            <span>Paskan Layar</span>
          </button>
        </div>
      </div>
    {:else}
      <div class="flex flex-1 flex-col items-center justify-center p-6 text-center">
        <header class="absolute inset-x-0 top-0 flex h-[60px] items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
          <button
            type="button"
            onclick={() => (leftDrawer = true)}
            aria-label="Buka daftar Workflow"
            class="inline-flex items-center gap-1.5 rounded-full border border-border-strong px-3 py-1 text-[13px] font-bold text-ink"
          >
            <Icon icon="lucide:panel-left" class="size-4" />
            Daftar Alur
          </button>
        </header>
        <div class="animate-panel-enter max-w-md rounded-[16px] border border-border bg-surface p-7 shadow-sm">
          <span class="mx-auto flex size-12 items-center justify-center rounded-[14px] bg-transit-soft text-transit">
            <Icon icon="lucide:route" class="size-6" />
          </span>
          <h1 class="mt-4 text-[18px] font-extrabold text-ink">Selamat Datang di alur-in</h1>
          <p class="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
            Pilih salah satu alur kerja di sebelah kiri, atau klik <b class="text-ink">Buat Baru</b> untuk menyusun langkah otomatis Anda langkah demi langkah.
          </p>
          {#if message}
            <p role="status" class="mt-3 rounded-[8px] bg-surface-subtle px-3 py-2 text-[12px] font-semibold text-ink">{message}</p>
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
  <KnowledgeDialog open={knowledgeOpen} onClose={() => (knowledgeOpen = false)} onChanged={() => void refreshCollections()} />
  <GuideDialog open={guideOpen} onClose={() => (guideOpen = false)} />
</div>
