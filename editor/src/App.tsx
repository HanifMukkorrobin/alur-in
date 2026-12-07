import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import {
  addEdge,
  Background,
  BackgroundVariant,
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
  type NodeType,
  type ValidationError,
  type Workflow,
} from './catalog.ts';
import { AlurNode, CanvasViewContext, type FlowNode } from './AlurNode.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Panel } from './Panel.tsx';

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

const execMessage = (e: Execution) =>
  e.status === 'success' ? 'Execution sukses' : e.status === 'waiting' ? 'Execution menunggu approval' : `Execution gagal: ${e.error}`;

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
  const [runInputs, setRunInputs] = useState<Record<string, string>>({});
  const [savedSerialized, setSavedSerialized] = useState('');
  const [dragging, setDragging] = useState(false);
  const lastSerializedRef = useRef('');
  const fittedRef = useRef<string | null>(null);
  const openSeqRef = useRef(0);
  const execSeqRef = useRef(0);

  const runInput = (workflowId && runInputs[workflowId]) || '{}';
  const setRunInput = (v: string) => {
    if (workflowId) setRunInputs((m) => ({ ...m, [workflowId]: v }));
  };
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leftDrawer, setLeftDrawer] = useState(false);
  const [rightDrawer, setRightDrawer] = useState(false);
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
    void refreshWorkflows().then((list) => {
      if (list && !initializedRef.current && list.length > 0) {
        initializedRef.current = true;
        void open(list[0].id);
      }
    });
  }, [open, refreshWorkflows]);

  // Segarkan daftar nama key `.env` saat jendela kembali aktif (mis. sehabis mengedit `workflows/.env` di editor kode).
  useEffect(() => {
    if (!workflowId) return;
    const onFocus = () => void refreshCredentials(workflowId);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [workflowId, refreshCredentials]);

  // Jalankan fitView sekali saat Workflow pertama kali terbuka & Node selesai diukur (jangan reset pan/zoom saat resize jendela).
  useEffect(() => {
    if (!workflowId || !nodesInitialized || fittedRef.current === workflowId) return;
    fittedRef.current = workflowId;
    const raf = requestAnimationFrame(() => void fitView({ padding: 0.16, maxZoom: 1 }));
    return () => cancelAnimationFrame(raf);
  }, [workflowId, nodesInitialized, fitView]);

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
      setMessage('Menjalankan…');
      const r = await api.run(workflowId!, runInput);
      if (seq !== execSeqRef.current) return;
      if (r.status === 0) return setMessage('Engine tidak terjangkau');
      if (r.status !== 200 || !r.data || !('nodes' in r.data)) {
        return setMessage(`Gagal menjalankan: ${r.data && 'error' in r.data ? r.data.error : r.status}`);
      }
      setExec(r.data);
      setMessage(execMessage(r.data));
      void refreshExecutions(workflowId!);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (d: Decision) => {
    if (!exec) return;
    const seq = ++execSeqRef.current;
    const r = await api.approve(exec.id, d);
    if (seq !== execSeqRef.current) return;
    if (r.status === 0) {
      setMessage('Engine tidak terjangkau');
      return;
    }
    if (r.status !== 200 || !r.data || !('nodes' in r.data)) {
      setMessage(`Gagal mengirim keputusan: ${r.data && 'error' in r.data ? r.data.error : r.status}`);
      return;
    }
    setExec(r.data);
    setMessage(execMessage(r.data));
    void refreshExecutions(r.data.workflowId);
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
      setExec(r.data);
      setMessage(`Overlay execution ${new Date(r.data.startedAt).toLocaleTimeString('id-ID')}`);
    } else {
      setMessage(`Gagal memuat Execution (HTTP ${r.status})`);
    }
  };

  const addNode = (type: NodeType) => {
    let n = 1;
    while (nodes.some((x) => x.id === `${type}-${n}`)) n++;
    const id = `${type}-${n}`;
    setNodes((ns) => [
      ...ns.map((x) => ({ ...x, selected: false })),
      {
        id,
        type: 'alur',
        position: { x: 140 + ns.length * 36, y: 240 + ns.length * 28 },
        data: { type, params: structuredClone(CATALOG[type].defaults) },
        selected: true,
      },
    ]);
    setSelectedId(id);
  };

  const focusNode = useCallback(
    (id: string) => {
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
      setSelectedId(id);
      const target = getNode(id);
      if (target) {
        void setCenter(target.position.x + 110, target.position.y + 45, { zoom: 1, duration: 220 });
      }
    },
    [getNode, setCenter, setNodes],
  );

  const onConnect: OnConnect = useCallback(
    (c) => setEdges((es) => addEdge({ ...c, id: `e-${crypto.randomUUID()}` }, es)),
    [setEdges],
  );

  const view = useMemo(
    () => ({ exec, errorNodes: new Set(errors.flatMap((e) => (e.node ? [e.node] : []))), workflowId }),
    [exec, errors, workflowId],
  );

  const currentCanvasShape = useMemo(
    () => (exec && !dragging ? workflowShape(toWorkflow(name, nodes, edges)) : null),
    [exec, dragging, name, nodes, edges],
  );
  const execShapeMismatch = Boolean(exec && currentCanvasShape !== null && workflowShape(exec.workflow) !== currentCanvasShape);

  const errorEdges = new Set(errors.flatMap((e) => (e.edgeId ? [e.edgeId] : [])));
  const shownEdges = edges.map((e) => {
    if (errorEdges.has(e.id)) return { ...e, className: 'has-error', animated: true };
    if (exec) {
      const srcRun = exec.nodes[e.source];
      const handle = e.sourceHandle ?? 'main';
      const outItems = srcRun?.output?.[handle] ?? [];
      // Node sumber belum tercatat (gagal/waiting/belum jalan): gaya default, bukan skipped.
      if (srcRun?.status === 'skipped' || (srcRun?.status === 'success' && outItems.length === 0)) {
        return { ...e, className: 'edge-skipped', animated: false };
      }
      if (srcRun?.status === 'success') {
        return { ...e, className: 'edge-active', animated: false };
      }
    }
    return e;
  });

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
            className="fixed inset-0 z-20 bg-pine-950/35 lg:hidden"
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
        />

        <main className="flex min-w-0 flex-1 flex-col">
          {workflowId ? (
            <>
              <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-2.5 sm:gap-3 sm:px-4">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLeftDrawer(true)}
                    aria-label="Buka daftar Workflow"
                    className="rounded-[5px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
                  >
                    <Icon icon="lucide:panel-left" className="size-4" />
                  </button>

                  <input
                    className="min-w-0 max-w-[240px] flex-1 rounded-[5px] border border-border bg-surface-subtle px-2.5 py-1 text-[14px] font-semibold text-ink focus:border-pine-800 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-pine-800/30"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-label="Nama workflow"
                  />

                  <span className="hidden rounded border border-border bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-muted sm:inline-block">
                    {workflowId}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  {confirmDelete ? (
                    <div className="flex items-center gap-1 rounded-[5px] border border-fail/35 bg-[#FEF2F2] px-1.5 py-1">
                      <button
                        type="button"
                        onClick={remove}
                        disabled={busy}
                        className="rounded bg-fail px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C]"
                      >
                        Yakin hapus?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink"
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
                      className="inline-flex items-center gap-1.5 rounded-[5px] border border-border-strong bg-surface px-2 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-fail/50 hover:text-fail sm:px-2.5"
                    >
                      <Icon icon="lucide:trash" className="size-3.5" />
                      <span className="hidden sm:inline">Hapus</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={save}
                    disabled={busy}
                    aria-label={dirty ? 'Simpan (ada perubahan)' : 'Simpan'}
                    className="inline-flex items-center gap-1.5 rounded-[5px] border border-border-strong bg-surface px-2.5 py-1.5 text-[13px] font-semibold text-ink transition-colors hover:border-pine-800 hover:bg-surface-subtle disabled:opacity-50 sm:px-3"
                  >
                    <Icon icon="lucide:save" className="size-3.5" />
                    <span className="hidden sm:inline">Simpan</span>
                    {dirty && <span className="size-1.5 rounded-full bg-coral" />}
                  </button>

                  <button
                    id="btn-run-workflow"
                    type="button"
                    onClick={run}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-[5px] bg-coral px-3 py-1.5 text-[13px] font-semibold text-white shadow-xs transition-colors hover:bg-coral-hover disabled:opacity-60 sm:px-3.5"
                  >
                    <Icon icon={busy ? 'lucide:loader-circle' : 'lucide:play'} className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
                    {busy ? 'Menjalankan…' : 'Jalankan'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setRightDrawer(true)}
                    aria-label="Buka panel inspektor"
                    className="rounded-[5px] border border-border-strong p-1.5 text-ink hover:bg-canvas lg:hidden"
                  >
                    <Icon icon="lucide:panel-right" className="size-4" />
                  </button>
                </div>
              </header>

              {showStatusStrip && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-subtle px-3 py-1.5 text-[12px] transition-opacity duration-200 ease-out sm:px-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {errors.length > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded border border-fail/35 bg-[#FEF2F2] px-2 py-0.5 font-medium text-fail">
                        <Icon icon="lucide:circle-exclamation-point" className="size-3.5 shrink-0" />
                        <span>Tidak valid: {errors.length} error</span>
                      </span>
                    )}
                    {execShapeMismatch && (
                      <span className="inline-flex items-center gap-1.5 rounded border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 font-medium text-[#92400E]">
                        <Icon icon="lucide:triangle-alert" className="size-3.5 shrink-0" />
                        <span>Execution memakai versi Workflow berbeda</span>
                      </span>
                    )}
                    {exec && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors duration-200 ease-out ${
                          exec.status === 'success'
                            ? 'border-[#BBF7D0] bg-[#DCFCE7] text-[#166534]'
                            : exec.status === 'failed'
                              ? 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B]'
                              : exec.status === 'waiting'
                                ? 'border-[#99F6E4] bg-[#CCFBF1] text-[#115E59]'
                                : 'border-border bg-canvas text-ink-muted'
                        }`}
                      >
                        Execution: {exec.status} · {exec.output.length} item
                        <button
                          type="button"
                          onClick={() => {
                            setExec(null);
                            if (errors.length === 0) setMessage('');
                          }}
                          aria-label="Tutup overlay Execution"
                          className="ml-0.5 rounded p-0.5 hover:bg-black/10"
                        >
                          <Icon icon="lucide:x" className="size-3" />
                        </button>
                      </span>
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
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeDragStart={() => setDragging(true)}
                  onNodeDragStop={() => setDragging(false)}
                  onSelectionChange={({ nodes: sel }) => setSelectedId(sel.length === 1 ? sel[0].id : null)}
                  forceColorMode="light"
                  minZoom={0.25}
                  fitView
                >
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#C8CEC3" />
                  <Controls showInteractive={false} />
                </ReactFlow>

                <div className="pointer-events-none absolute bottom-3 left-14 hidden items-center gap-3 rounded-[5px] border border-border bg-surface/95 px-3 py-1.5 font-mono text-[11px] text-ink-muted shadow-xs sm:flex">
                  <span className="tabular-nums">
                    {nodes.length} Node · {edges.length} Connection
                  </span>
                  {exec && (
                    <span className="flex items-center gap-2.5 border-l border-border pl-3">
                      <span className="inline-flex items-center gap-1 text-ok">
                        <span className="inline-block h-0.5 w-3 bg-ok" /> Aktif
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#475569]">
                        <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-[#475569]" /> Skipped
                      </span>
                    </span>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <header className="absolute inset-x-0 top-0 flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
                <button
                  type="button"
                  onClick={() => setLeftDrawer(true)}
                  aria-label="Buka daftar Workflow"
                  className="inline-flex items-center gap-1.5 rounded-[5px] border border-border-strong px-2.5 py-1 text-[13px] font-medium text-ink"
                >
                  <Icon icon="lucide:panel-left" className="size-4" />
                  Workflow
                </button>
              </header>
              <div className="max-w-sm rounded-[8px] border border-border bg-surface p-6 shadow-xs">
                <Icon icon="lucide:workflow" className="mx-auto size-8 text-pine-900" />
                <h1 className="mt-3 text-[16px] font-bold text-ink">Belum ada Workflow aktif</h1>
                <p className="mt-1 text-[13px] text-ink-muted">
                  Pilih Workflow di sidebar kiri, atau buat Workflow baru untuk mulai merakit Node dan menguji Execution.
                </p>
                {message && (
                  <p role="status" className="mt-3 text-[13px] font-medium text-ink">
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
            node={selected}
            nodes={nodes}
            setNodes={setNodes}
            setEdges={setEdges}
            setSelectedId={setSelectedId}
            onFocusNode={focusNode}
            errors={errors}
            exec={exec}
            credentials={credentials}
            runInput={runInput}
            setRunInput={setRunInput}
            mobileOpen={rightDrawer}
            onCloseMobile={() => setRightDrawer(false)}
            onDecide={decide}
          />
        )}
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
