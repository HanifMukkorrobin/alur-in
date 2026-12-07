import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import {
  addEdge,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Edge,
  type OnConnect,
} from '@xyflow/react';
import { api } from './api.ts';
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
} from './catalog.ts';
import { AlurEdge } from './AlurEdge.tsx';
import { AlurNode, CanvasViewContext, type FlowNode } from './AlurNode.tsx';
import { GuideDialog } from './Guide.tsx';
import { KnowledgeDialog } from './KnowledgeDialog.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Panel } from './Panel.tsx';
import { applyExecutionEvent, createExecutionSocket, type ExecutionEvent, type ExecutionSocket } from './ws.ts';

// ---------- Konversi workflow <-> React Flow ----------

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
      type: 'alur',
      source: c.from,
      sourceHandle: c.output,
      target: c.to,
    })),
  };
}

function toWorkflow(name: string, nodes: FlowNode[], edges: Edge[]): Workflow {
  return {
    name,
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.type,
      params: n.data.params,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    })),
    connections: edges.map((e) => ({ from: e.source, output: e.sourceHandle ?? 'main', to: e.target })),
  };
}

const nodeTypes = { alur: AlurNode };
const edgeTypes = { alur: AlurEdge };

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

function EditorShell() {
  const { setCenter, getNode, fitView } = useReactFlow<FlowNode>();
  const nodesInitialized = useNodesInitialized({ includeHiddenNodes: false });
  const [workflows, setWorkflows] = useState<{ id: string; name: string | null }[]>([]);
  const [workflowsFailed, setWorkflowsFailed] = useState(false);
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [errors, setErrors] = useState<(ValidationError & { edgeId?: string })[]>([]);
  const [exec, setExec] = useState<Execution | null>(null);
  const [executions, setExecutions] = useState<ExecutionSummary[]>([]);
  const [credentials, setCredentials] = useState<CredentialInfo[]>([]);
  const [collections, setCollections] = useState<KnowledgeCollectionSummary[]>([]);
  const [runInputs, setRunInputs] = useState<Record<string, string>>({});
  const [savedSerialized, setSavedSerialized] = useState('');
  const [dragging, setDragging] = useState(false);
  const lastSerializedRef = useRef('');
  const fittedRef = useRef<string | null>(null);
  const openSeqRef = useRef(0);
  const execSeqRef = useRef(0);
  const wsRef = useRef<ExecutionSocket | null>(null);
  const workflowIdRef = useRef<string | null>(null);
  const execRef = useRef<Execution | null>(null);
  const eventBufferRef = useRef<Map<string, ExecutionEvent[]>>(new Map());

  workflowIdRef.current = workflowId;
  execRef.current = exec;

  const runInput = (workflowId && runInputs[workflowId]) || '{}';
  const setRunInput = (v: string) => {
    if (workflowId) setRunInputs((m) => ({ ...m, [workflowId]: v }));
  };
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leftDrawer, setLeftDrawer] = useState(false);
  const [rightDrawer, setRightDrawer] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const initializedRef = useRef(false);

  // Gagal memuat (mis. engine mati) jangan ditampilkan sebagai daftar kosong.
  const refreshWorkflows = useCallback(
    () =>
      api.listWorkflows().then((r) => {
        if (r.status !== 200 || !Array.isArray(r.data)) {
          setWorkflowsFailed(true);
          setMessage(r.status === 0 ? 'Engine tidak terjangkau: gagal memuat daftar Workflow' : `Gagal memuat daftar Workflow (HTTP ${r.status})`);
          return null;
        }
        setWorkflows(r.data);
        setWorkflowsFailed(false);
        return r.data;
      }),
    [],
  );

  const refreshExecutions = useCallback(
    (id: string) => api.listExecutions(id).then((r) => setExecutions(r.status === 200 && Array.isArray(r.data) ? r.data : [])),
    [],
  );

  const refreshCredentials = useCallback(
    (id: string) =>
      api.listCredentials(id).then((r) => setCredentials(r.status === 200 && Array.isArray(r.data?.credentials) ? r.data.credentials : [])),
    [],
  );

  const refreshCollections = useCallback(
    () => api.listKnowledge().then((r) => setCollections(r.status === 200 && Array.isArray(r.data) ? r.data : [])),
    [],
  );

  const show = useCallback(
    (wf: Workflow, id: string, markSaved: boolean) => {
      const flow = fromWorkflow(wf);
      const serialized = JSON.stringify(toWorkflow(wf.name, flow.nodes, flow.edges));
      lastSerializedRef.current = serialized;
      setSavedSerialized(markSaved ? serialized : '');
      fittedRef.current = null;
      setWorkflowId(id);
      setName(wf.name);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setSelectedId(null);
      setErrors([]);
      setExec(null);
      setMessage('');
      setConfirmDelete(false);
    },
    [setEdges, setNodes],
  );

  const open = useCallback(
    async (id: string) => {
      const seq = ++openSeqRef.current;
      const r = await api.getWorkflow(id);
      if (seq !== openSeqRef.current) return;
      if (r.status !== 200) {
        const detail = (r.data as { error?: string } | undefined)?.error;
        setMessage(r.status === 0 ? 'Engine tidak terjangkau' : `Gagal memuat "${id}"${detail ? `: ${detail}` : ''}`);
        return;
      }
      show(r.data, id, true);
      void refreshExecutions(id);
      void refreshCredentials(id);
    },
    [refreshCredentials, refreshExecutions, show],
  );

  useEffect(() => {
    void refreshCollections();
    void refreshWorkflows().then((list) => {
      if (list && !initializedRef.current && list.length > 0) {
        initializedRef.current = true;
        void open(list[0].id);
      }
    });
  }, [open, refreshCollections, refreshWorkflows]);

  // Segarkan daftar nama key `.env` saat jendela kembali aktif (mis. sehabis mengedit `workflows/.env` di editor kode).
  useEffect(() => {
    if (!workflowId) return;
    const onFocus = () => void refreshCredentials(workflowId);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [workflowId, refreshCredentials]);

  // Satu koneksi WebSocket per sesi Editor untuk live update Execution & sinkronisasi Riwayat Execution.
  useEffect(() => {
    const drainBuffer = (initial: Execution): Execution => {
      const buffered = eventBufferRef.current.get(initial.id);
      if (!buffered || buffered.length === 0) return initial;
      eventBufferRef.current.delete(initial.id);
      let cur = initial;
      for (const ev of buffered) cur = applyExecutionEvent(cur, ev);
      return cur;
    };

    const socket = createExecutionSocket({
      onOpen: () => {
        const wfId = workflowIdRef.current;
        if (wfId) void refreshExecutions(wfId);
        const curExec = execRef.current;
        if (curExec && curExec.status === 'running') {
          void api.getExecution(curExec.id).then((r) => {
            if (r.status === 200 && r.data && 'nodes' in r.data && execRef.current?.id === r.data.id) {
              setExec(drainBuffer(r.data));
            }
          });
        }
      },
      onEvent: (ev) => {
        const activeWfId = workflowIdRef.current;
        if (ev.type === 'execution.started' || ev.type === 'execution.updated' || ev.type === 'execution.finished') {
          if (activeWfId && ev.workflowId === activeWfId) {
            setExecutions((prev) => upsertExecutionSummary(prev, ev.execution));
          }
        } else if (ev.type === 'execution.deleted') {
          if (activeWfId && ev.workflowId === activeWfId) {
            setExecutions((prev) => prev.filter((x) => x.id !== ev.executionId));
          }
          if (execRef.current?.id === ev.executionId) {
            setExec(null);
            setMessage('Execution dihapus');
          }
          eventBufferRef.current.delete(ev.executionId);
          return;
        } else if (ev.type === 'executions.cleared') {
          const removedSet = new Set(ev.deletedIds);
          if (activeWfId && ev.workflowId === activeWfId) {
            setExecutions((prev) => prev.filter((x) => !removedSet.has(x.id)));
          }
          if (execRef.current && removedSet.has(execRef.current.id)) {
            setExec(null);
          }
          for (const id of ev.deletedIds) eventBufferRef.current.delete(id);
          return;
        }

        if (!('executionId' in ev)) return;
        const curExec = execRef.current;
        if (curExec && curExec.id === ev.executionId) {
          const next = applyExecutionEvent(curExec, ev);
          setExec(next);
          if (ev.type === 'execution.updated' && ev.status === 'waiting') {
            const waitNode = findWaitingApprovalNode(next);
            if (waitNode) setSelectedId(waitNode);
            setMessage(execMessage(next));
          } else if (ev.type === 'execution.finished') {
            setMessage(next.parentExecutionId ? `${execMessage(next)} · Execution induk juga diperbarui` : execMessage(next));
          }
        } else if (
          ev.type === 'node.started' ||
          ev.type === 'node.finished' ||
          ev.type === 'execution.updated' ||
          ev.type === 'execution.finished'
        ) {
          const buf = eventBufferRef.current.get(ev.executionId) ?? [];
          buf.push(ev);
          if (buf.length > 200) buf.shift();
          eventBufferRef.current.set(ev.executionId, buf);
          if (eventBufferRef.current.size > 20) {
            const oldest = eventBufferRef.current.keys().next().value;
            if (oldest) eventBufferRef.current.delete(oldest);
          }
        }
      },
    });
    wsRef.current = socket;
    return () => {
      socket.close();
      if (wsRef.current === socket) wsRef.current = null;
    };
  }, [refreshExecutions]);

  useEffect(() => {
    wsRef.current?.setWorkflow(workflowId);
  }, [workflowId]);

  useEffect(() => {
    wsRef.current?.setExecution(exec?.id ?? null);
  }, [exec?.id]);

  // Jalankan fitView sekali saat Workflow pertama kali terbuka & Node selesai diukur (jangan reset pan/zoom saat resize jendela).
  useEffect(() => {
    if (!workflowId || !nodesInitialized || fittedRef.current === workflowId) return;
    fittedRef.current = workflowId;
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
  }, [workflowId, nodesInitialized, fitView, setCenter, nodes]);

  const currentSerialized = useMemo(() => {
    if (dragging) return lastSerializedRef.current;
    const next = JSON.stringify(toWorkflow(name, nodes, edges));
    lastSerializedRef.current = next;
    return next;
  }, [dragging, name, nodes, edges]);

  const dirty = workflowId !== null && (dragging || currentSerialized !== savedSerialized);
  const confirmLeave = () => !dirty || window.confirm('Perubahan belum disimpan akan hilang. Lanjutkan?');
  const openWorkflow = (id: string) => {
    if (confirmLeave()) void open(id);
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const createWorkflow = (id: string) => {
    if (!confirmLeave()) return;
    ++openSeqRef.current;
    show({ name: id, nodes: [{ id: 'mulai', type: 'manualTrigger', params: {} }], connections: [] }, id, false);
    setExecutions([]);
    void refreshCredentials(id);
    setMessage('Workflow baru, belum disimpan');
  };

  const remove = async () => {
    if (!workflowId) return;
    const r = await api.deleteWorkflow(workflowId);
    if (r.status === 0) {
      setConfirmDelete(false);
      return setMessage('Engine tidak terjangkau');
    }
    if (r.status !== 204 && r.status !== 404) {
      setConfirmDelete(false);
      return setMessage(`Gagal menghapus: ${(r.data as { error?: string } | undefined)?.error ?? `HTTP ${r.status}`}`);
    }
    setWorkflowId(null);
    setNodes([]);
    setEdges([]);
    setExec(null);
    setExecutions([]);
    setCredentials([]);
    setSavedSerialized('');
    setConfirmDelete(false);
    setMessage('');
    void refreshWorkflows();
  };

  const save = async (): Promise<boolean> => {
    if (!workflowId) return false;
    const r = await api.saveWorkflow(workflowId, toWorkflow(name, nodes, edges));
    if (r.status === 0) {
      setMessage('Engine tidak terjangkau');
      return false;
    }
    if (r.status === 200 && 'nodes' in r.data) {
      // Samakan params lokal dengan hasil normalisasi server (default Zod) agar tidak muncul false-positive diff setelah Jalankan.
      const savedWf = r.data;
      const byId = new Map(savedWf.nodes.map((n) => [n.id, n.params]));
      const nextNodes = nodes.map((n) => (byId.has(n.id) ? { ...n, data: { ...n.data, params: byId.get(n.id)! } } : n));
      setNodes(nextNodes);
      const serialized = JSON.stringify(toWorkflow(savedWf.name, nextNodes, edges));
      lastSerializedRef.current = serialized;
      setSavedSerialized(serialized);
      setErrors([]);
      setMessage('Tersimpan');
      void refreshWorkflows();
      void refreshCredentials(workflowId);
      return true;
    }
    const errs =
      r.data && typeof r.data === 'object' && 'errors' in r.data && Array.isArray(r.data.errors)
        ? r.data.errors
        : [{ message: (r.data as { error?: string } | undefined)?.error ?? `HTTP ${r.status}` }];
    // Indeks connection = urutan edges saat dikirim.
    setErrors(errs.map((e) => ({ ...e, edgeId: e.connection === undefined ? undefined : edges[e.connection]?.id })));
    setMessage(`Tidak valid: ${errs.length} error`);
    return false;
  };

  const applyBufferedEvents = (initial: Execution): Execution => {
    const buffered = eventBufferRef.current.get(initial.id);
    if (!buffered || buffered.length === 0) return initial;
    eventBufferRef.current.delete(initial.id);
    let cur = initial;
    for (const ev of buffered) cur = applyExecutionEvent(cur, ev);
    return cur;
  };

  const run = async () => {
    try {
      JSON.parse(runInput || '{}');
    } catch {
      return setMessage('Input run harus JSON');
    }
    setBusy(true);
    try {
      if (!(await save())) return;
      const seq = ++execSeqRef.current;
      const useAsync = Boolean(wsRef.current?.isConnected());
      setMessage('Menjalankan…');
      const r = await api.run(workflowId!, runInput, { async: useAsync });
      if (seq !== execSeqRef.current) return;
      if (r.status === 0) return setMessage('Engine tidak terjangkau');
      if ((r.status !== 200 && r.status !== 202) || !r.data || !('nodes' in r.data)) {
        return setMessage(`Gagal menjalankan: ${r.data && 'error' in r.data ? r.data.error : r.status}`);
      }
      const next = applyBufferedEvents(r.data);
      setExec(next);
      setExecutions((prev) => upsertExecutionSummary(prev, toSummary(next)));
      setMessage(execMessage(next));
      if (next.status === 'waiting') {
        const waitNode = findWaitingApprovalNode(next);
        if (waitNode) setSelectedId(waitNode);
      }
      if (next.status !== 'running') void refreshExecutions(workflowId!);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (d: Decision) => {
    if (!exec) return;
    const seq = ++execSeqRef.current;
    const useAsync = Boolean(wsRef.current?.isConnected());
    const r = await api.approve(exec.id, d, { async: useAsync });
    if (seq !== execSeqRef.current) return;
    if (r.status === 0) {
      setMessage('Engine tidak terjangkau');
      return;
    }
    if ((r.status !== 200 && r.status !== 202) || !r.data || !('nodes' in r.data)) {
      setMessage(`Gagal mengirim keputusan: ${r.data && 'error' in r.data ? r.data.error : r.status}`);
      return;
    }
    const next = applyBufferedEvents(r.data);
    setExec(next);
    setExecutions((prev) => upsertExecutionSummary(prev, toSummary(next)));
    if (next.status === 'running') {
      setMessage('Melanjutkan…');
    } else {
      setMessage(next.parentExecutionId ? `${execMessage(next)} · Execution induk juga diperbarui` : execMessage(next));
      void refreshExecutions(next.workflowId);
    }
  };

  const deleteExecution = async (id: string) => {
    const r = await api.deleteExecution(id);
    if (r.status === 0) {
      setMessage('Engine tidak terjangkau');
      return;
    }
    if (r.status !== 204 && r.status !== 404) {
      const detail = (r.data as { error?: string } | undefined)?.error;
      setMessage(`Gagal menghapus Execution${detail ? `: ${detail}` : ` (HTTP ${r.status})`}`);
      return;
    }
    setExecutions((prev) => prev.filter((x) => x.id !== id));
    if (execRef.current?.id === id) {
      setExec(null);
      setMessage('Execution dihapus');
    }
  };

  const clearExecutions = async () => {
    if (!workflowId) return;
    const r = await api.clearExecutions(workflowId);
    if (r.status === 0) {
      setMessage('Engine tidak terjangkau');
      return;
    }
    if (r.status !== 200) {
      setMessage(`Gagal membersihkan riwayat: ${r.data?.error ?? `HTTP ${r.status}`}`);
      return;
    }
    if (execRef.current && (execRef.current.status === 'success' || execRef.current.status === 'failed')) {
      setExec(null);
    }
    setMessage(`${r.data.deleted} riwayat Execution dihapus`);
    void refreshExecutions(workflowId);
  };

  const openExecution = async (id: string) => {
    const seq = ++execSeqRef.current;
    const r = await api.getExecution(id);
    if (seq !== execSeqRef.current) return;
    if (r.status === 0) {
      setMessage('Engine tidak terjangkau');
      return;
    }
    if (r.status === 200 && r.data && 'nodes' in r.data) {
      const targetExec = r.data;
      if (targetExec.workflowId !== workflowId) {
        const wfRes = await api.getWorkflow(targetExec.workflowId);
        if (seq !== execSeqRef.current) return;
        if (wfRes.status === 200 && wfRes.data && 'nodes' in wfRes.data) {
          show(wfRes.data, targetExec.workflowId, true);
        } else {
          show(targetExec.workflow, targetExec.workflowId, false);
        }
        void refreshExecutions(targetExec.workflowId);
        void refreshCredentials(targetExec.workflowId);
      }
      setExec(targetExec);
      const waitNode = findWaitingApprovalNode(targetExec);
      if (waitNode) setSelectedId(waitNode);
      setMessage(`Overlay execution ${new Date(targetExec.startedAt).toLocaleTimeString('id-ID')}`);
    } else {
      setMessage(`Gagal memuat Execution (HTTP ${r.status})`);
    }
  };

  const addNode = (type: NodeType) => {
    let n = 1;
    while (nodes.some((x) => x.id === `${type}-${n}`)) n++;
    const id = `${type}-${n}`;
    const lastNode = nodes[nodes.length - 1];
    const nextPos = lastNode
      ? { x: Math.round(lastNode.position.x + 280), y: Math.round(lastNode.position.y) }
      : { x: 140, y: 200 };
    setNodes((ns) => [
      ...ns.map((x) => ({ ...x, selected: false })),
      {
        id,
        type: 'alur',
        position: nextPos,
        data: { type, params: structuredClone(CATALOG[type].defaults) },
        selected: true,
      },
    ]);
    setSelectedId(id);
    requestAnimationFrame(() => {
      void setCenter(nextPos.x + 120, nextPos.y + 60, { zoom: 1, duration: 240 });
    });
  };

  const focusNode = useCallback(
    (id: string) => {
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
      setSelectedId(id);
      const target = getNode(id);
      if (target) {
        void setCenter(target.position.x + 120, target.position.y + 60, { zoom: 1, duration: 240 });
      }
    },
    [getNode, setCenter, setNodes],
  );

  const onConnect: OnConnect = useCallback(
    (c) => setEdges((es) => addEdge({ ...c, type: 'alur', id: `e-${crypto.randomUUID()}` }, es)),
    [setEdges],
  );

  const stepIndexMap = useMemo(() => new Map(nodes.map((n, i) => [n.id, i + 1])), [nodes]);

  const view = useMemo(
    () => ({ exec, errorNodes: new Set(errors.flatMap((e) => (e.node ? [e.node] : []))), workflowId, stepIndexMap }),
    [exec, errors, workflowId, stepIndexMap],
  );

  const currentCanvasShape = useMemo(
    () => (exec && !dragging ? workflowShape(toWorkflow(name, nodes, edges)) : null),
    [exec, dragging, name, nodes, edges],
  );
  const execShapeMismatch = Boolean(exec && currentCanvasShape !== null && workflowShape(exec.workflow) !== currentCanvasShape);

  const errorEdges = new Set(errors.flatMap((e) => (e.edgeId ? [e.edgeId] : [])));
  const shownEdges = edges.map((e) => {
    if (errorEdges.has(e.id)) return { ...e, type: 'alur', className: 'has-error', animated: true, data: { ...e.data, running: false } };
    if (exec) {
      const srcRun = exec.nodes[e.source];
      const tgtRun = exec.nodes[e.target];
      const handle = e.sourceHandle ?? 'main';
      const outItems = srcRun?.output?.[handle] ?? [];
      if (srcRun?.status === 'skipped' || (srcRun?.status === 'success' && outItems.length === 0)) {
        return { ...e, type: 'alur', className: 'edge-skipped', animated: false, data: { ...e.data, running: false } };
      }
      if (srcRun?.status === 'success' && tgtRun?.status === 'running') {
        return { ...e, type: 'alur', className: 'edge-running', animated: true, data: { ...e.data, running: true } };
      }
      if (srcRun?.status === 'success') {
        return { ...e, type: 'alur', className: 'edge-active', animated: false, data: { ...e.data, running: false } };
      }
    }
    return { ...e, type: 'alur', data: { ...e.data, running: false } };
  });

  const runningNodeId = exec?.status === 'running' ? Object.keys(exec.nodes).find((nid) => exec.nodes[nid].status === 'running') : undefined;
  const waitingNodeId = exec ? findWaitingApprovalNode(exec) : undefined;
  const isRunning = busy || exec?.status === 'running';
  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  const showStatusStrip = errors.length > 0 || Boolean(message) || Boolean(exec);

  return (
    <CanvasViewContext.Provider value={view}>
      <div className="relative flex h-screen w-screen overflow-hidden bg-canvas text-ink">
        {(leftDrawer || rightDrawer) && (
          <div
            onClick={() => {
              setLeftDrawer(false);
              setRightDrawer(false);
            }}
            className="fixed inset-0 z-20 bg-pine-950/40 backdrop-blur-[1px] transition-opacity lg:hidden"
          />
        )}

        <Sidebar
          workflows={workflows}
          workflowsFailed={workflowsFailed}
          workflowId={workflowId}
          executions={executions}
          activeExecId={exec?.id ?? null}
          mobileOpen={leftDrawer}
          onCloseMobile={() => setLeftDrawer(false)}
          onOpenWorkflow={openWorkflow}
          onCreateWorkflow={createWorkflow}
          onAddNode={addNode}
          onOpenExecution={openExecution}
          onDeleteExecution={deleteExecution}
          onClearExecutions={clearExecutions}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          {workflowId ? (
            <>
              <header className="flex h-[60px] shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 sm:gap-3 sm:px-5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLeftDrawer(true)}
                    aria-label="Buka daftar Workflow"
                    className="rounded-[8px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
                  >
                    <Icon icon="lucide:panel-left" className="size-4" />
                  </button>

                  <input
                    className="min-w-[140px] max-w-[260px] flex-1 rounded-[8px] border border-border bg-surface-subtle px-3 py-1.5 text-[14px] font-bold text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25 sm:min-w-[215px]"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-label="Nama workflow"
                  />

                  <button
                    type="button"
                    onClick={() => {
                      if (waitingNodeId) focusNode(waitingNodeId);
                      else if (errors[0]?.node) focusNode(errors[0].node);
                      else setRightDrawer(true);
                    }}
                    className={`hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors xl:inline-flex ${
                      errors.length > 0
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
                                  : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                    }`}
                  >
                    <span
                      className={`size-2 rounded-full ${
                        errors.length > 0 || exec?.status === 'failed'
                          ? 'bg-fail'
                          : exec?.status === 'running'
                            ? 'bg-transit'
                            : exec?.status === 'waiting'
                              ? 'bg-[#0F766E]'
                              : dirty
                                ? 'bg-[#D97706]'
                                : 'bg-[#16A34A]'
                      }`}
                    />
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

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setKnowledgeOpen(true)}
                    aria-haspopup="dialog"
                    title="Kelola Dokumen Knowledge"
                    className="hidden items-center gap-1.5 rounded-full border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] font-bold text-ink transition-all hover:border-transit hover:text-transit active:scale-[0.98] md:inline-flex"
                  >
                    <Icon icon="lucide:database" className="size-3.5 text-[#047857]" />
                    <span>Knowledge</span>
                    <span className="rounded-full bg-surface-subtle px-1.5 font-mono text-[10px] text-ink-muted">{collections.length}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setGuideOpen(true)}
                    aria-haspopup="dialog"
                    title="Panduan Penggunaan"
                    className="hidden items-center gap-1.5 rounded-full border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] font-bold text-ink transition-all hover:border-transit hover:text-transit active:scale-[0.98] sm:inline-flex"
                  >
                    <Icon icon="lucide:book-open" className="size-3.5 text-transit" />
                    <span>Panduan</span>
                  </button>

                  {confirmDelete ? (
                    <div className="animate-panel-enter flex items-center gap-1.5 rounded-full border border-fail/35 bg-[#FEF2F2] px-2.5 py-1">
                      <button
                        type="button"
                        onClick={remove}
                        disabled={busy}
                        className="rounded-full bg-fail px-2.5 py-0.5 text-[11px] font-bold text-white hover:bg-[#B91C1C]"
                      >
                        Yakin hapus?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-ink"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      disabled={busy}
                      aria-label="Hapus"
                      title="Hapus alur ini"
                      className="inline-flex items-center justify-center rounded-full border border-border-strong bg-surface p-2 text-ink-muted transition-all hover:border-fail/50 hover:text-fail active:scale-[0.98]"
                    >
                      <Icon icon="lucide:trash" className="size-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={save}
                    disabled={busy}
                    aria-label={dirty ? 'Simpan (ada perubahan)' : 'Simpan'}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-[13px] font-bold text-ink transition-all hover:border-transit hover:text-transit active:scale-[0.98] disabled:opacity-50 sm:px-3.5"
                  >
                    <Icon icon="lucide:save" className="size-3.5" />
                    <span className="hidden sm:inline">Simpan</span>
                    {dirty && <span className="size-2 rounded-full bg-[#D97706]" />}
                  </button>

                  <button
                    id="btn-run-workflow"
                    type="button"
                    onClick={run}
                    disabled={isRunning}
                    className="inline-flex items-center gap-1.5 rounded-full bg-transit px-3.5 py-1.5 text-[13px] font-bold text-white shadow-[0_2px_8px_rgba(2,132,199,0.28)] transition-all hover:bg-transit-hover active:scale-[0.98] disabled:opacity-60 sm:px-4"
                  >
                    <Icon icon={isRunning ? 'lucide:loader-circle' : 'lucide:play'} className={`size-3.5 ${isRunning ? 'animate-spin' : ''}`} />
                    {isRunning ? 'Menjalankan…' : 'Jalankan'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setRightDrawer(true)}
                    aria-label="Buka panel inspektor"
                    className="rounded-[8px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
                  >
                    <Icon icon="lucide:panel-right" className="size-4" />
                  </button>
                </div>
              </header>

              {showStatusStrip && (
                <div className="animate-panel-enter flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-subtle px-3 py-2 text-[12px] sm:px-5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {errors.length > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-fail/35 bg-[#FEF2F2] px-3 py-0.5 font-bold text-fail">
                        <Icon icon="lucide:circle-exclamation-point" className="size-3.5 shrink-0" />
                        <span>{errors.length} bagian perlu diperbaiki</span>
                      </span>
                    )}
                    {execShapeMismatch && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-3 py-0.5 font-bold text-[#92400E]">
                        <Icon icon="lucide:triangle-alert" className="size-3.5 shrink-0" />
                        <span>Hasil ini memakai versi alur sebelumnya</span>
                      </span>
                    )}
                    {exec && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px] font-bold tabular-nums transition-colors duration-200 ${
                          exec.status === 'running'
                            ? 'border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]'
                            : exec.status === 'success'
                              ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#15803D]'
                              : exec.status === 'failed'
                                ? 'border-[#FECACA] bg-[#FEE2E2] text-[#B91C1C]'
                                : exec.status === 'waiting'
                                  ? 'border-[#99F6E4] bg-[#CCFBF1] text-[#0F766E]'
                                  : 'border-border bg-canvas text-ink-muted'
                        }`}
                      >
                        {exec.status === 'running' && (
                          <>
                            <Icon icon="lucide:loader-circle" className="size-3 animate-spin" />
                            <span>Berjalan{runningNodeId ? ` · langkah ${runningNodeId}` : '…'}</span>
                          </>
                        )}
                        {exec.status === 'success' && (
                          <>
                            <Icon icon="lucide:circle-check" className="size-3" />
                            <span>Selesai · {exec.output.length} hasil</span>
                          </>
                        )}
                        {exec.status === 'failed' && (
                          <>
                            <Icon icon="lucide:circle-x" className="size-3" />
                            <span>Gagal</span>
                          </>
                        )}
                        {exec.status === 'waiting' && (
                          <>
                            <Icon icon="lucide:user-check" className="size-3" />
                            <span>Menunggu Persetujuan</span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setExec(null);
                            if (errors.length === 0) setMessage('');
                          }}
                          aria-label="Tutup overlay Execution"
                          className="ml-0.5 rounded-full p-0.5 hover:bg-black/10"
                        >
                          <Icon icon="lucide:x" className="size-3" />
                        </button>
                      </span>
                    )}
                    {waitingNodeId && (
                      <button
                        type="button"
                        onClick={() => focusNode(waitingNodeId)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3 py-0.5 text-[11px] font-bold text-white transition-all hover:bg-[#115E59] active:scale-[0.97]"
                      >
                        Putuskan Sekarang
                        <Icon icon="lucide:arrow-right" className="size-3" />
                      </button>
                    )}
                    {message && errors.length === 0 && <span className="truncate font-medium text-ink-muted">{message}</span>}
                  </div>
                </div>
              )}

              <div className="relative flex-1 min-h-0">
                <ReactFlow
                  nodes={nodes}
                  edges={shownEdges}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeDragStart={() => setDragging(true)}
                  onNodeDragStop={() => setDragging(false)}
                  onSelectionChange={({ nodes: sel }) => setSelectedId(sel.length === 1 ? sel[0].id : null)}
                  forceColorMode="light"
                  minZoom={0.2}
                  fitView
                  fitViewOptions={{ padding: 0.2, minZoom: 0.65, maxZoom: 1 }}
                >
                  <Controls showInteractive={false} />
                </ReactFlow>

                {nodes.length <= 1 && (
                  <div className="animate-panel-enter pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center px-4">
                    <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full border border-[#BAE6FD] bg-surface/95 px-4 py-2 text-[12px] shadow-sm">
                      <Icon icon="lucide:sparkles" className="size-4 text-transit" />
                      <span className="font-semibold text-ink">
                        Tips: Tambah langkah dari menu kiri, tarik garis dari titik kanan kartu ke kartu berikutnya, lalu klik <b>Jalankan</b>.
                      </span>
                    </div>
                  </div>
                )}

                <div className="absolute bottom-3 left-14 z-10 flex items-center gap-2 rounded-full border border-border bg-surface/95 px-3 py-1.5 text-[11px] font-semibold text-ink-muted shadow-sm sm:gap-2.5 sm:px-3.5">
                  <span className="font-mono tabular-nums">
                    {nodes.length} Langkah<span className="hidden sm:inline"> · {edges.length} Jalur</span>
                  </span>
                  {exec && (
                    <span className="hidden items-center gap-2.5 border-l border-border pl-2.5 sm:flex">
                      <span className="inline-flex items-center gap-1 text-ok">
                        <span className="inline-block h-0.5 w-3 rounded bg-[#16A34A]" /> Dilewati Data
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#64748B]">
                        <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-[#94A3B8]" /> Tidak Terpakai
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => void fitView({ padding: 0.16, minZoom: 0.2, maxZoom: 1, duration: 260 })}
                    className="inline-flex items-center gap-1 border-l border-border pl-2 font-bold text-transit transition-colors hover:text-transit-hover sm:pl-2.5"
                  >
                    <Icon icon="lucide:maximize-2" className="size-3" />
                    <span>Paskan Layar</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <header className="absolute inset-x-0 top-0 flex h-[60px] items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
                <button
                  type="button"
                  onClick={() => setLeftDrawer(true)}
                  aria-label="Buka daftar Workflow"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border-strong px-3 py-1 text-[13px] font-bold text-ink"
                >
                  <Icon icon="lucide:panel-left" className="size-4" />
                  Daftar Alur
                </button>
              </header>
              <div className="animate-panel-enter max-w-md rounded-[16px] border border-border bg-surface p-7 shadow-sm">
                <span className="mx-auto flex size-12 items-center justify-center rounded-[14px] bg-transit-soft text-transit">
                  <Icon icon="lucide:route" className="size-6" />
                </span>
                <h1 className="mt-4 text-[18px] font-extrabold text-ink">Selamat Datang di alur-in</h1>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
                  Pilih salah satu alur kerja di sebelah kiri, atau klik <b className="text-ink">Buat Baru</b> untuk menyusun langkah otomatis Anda langkah demi langkah.
                </p>
                {message && (
                  <p role="status" className="mt-3 rounded-[8px] bg-surface-subtle px-3 py-2 text-[12px] font-semibold text-ink">
                    {message}
                  </p>
                )}
              </div>
            </div>
          )}
        </main>

        {workflowId && (
          <Panel
            workflowId={workflowId}
            workflows={workflows}
            collections={collections}
            node={selected}
            nodes={nodes}
            setNodes={setNodes}
            setEdges={setEdges}
            setSelectedId={setSelectedId}
            onFocusNode={focusNode}
            onOpenExecution={openExecution}
            errors={errors}
            exec={exec}
            credentials={credentials}
            runInput={runInput}
            setRunInput={setRunInput}
            mobileOpen={rightDrawer}
            onCloseMobile={() => setRightDrawer(false)}
            onDecide={decide}
            onDeleteExecution={deleteExecution}
          />
        )}
        <KnowledgeDialog open={knowledgeOpen} onClose={() => setKnowledgeOpen(false)} onChanged={() => void refreshCollections()} />
        <GuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
      </div>
    </CanvasViewContext.Provider>
  );
}

export function App() {
  return (
    <ReactFlowProvider>
      <EditorShell />
    </ReactFlowProvider>
  );
}
