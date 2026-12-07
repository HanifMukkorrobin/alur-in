import type {
  CredentialInfo,
  Decision,
  Execution,
  ExecutionSummary,
  KnowledgeCollectionSummary,
  KnowledgeDocDetail,
  KnowledgeDocSummary,
  KnowledgeEmbeddingConfig,
  KnowledgeSearchResult,
  ValidationError,
  Workflow,
} from './catalog.ts';

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        'x-alur-client': '1',
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
  } catch {
    return { status: 0, data: { error: 'Engine tidak terjangkau' } as T };
  }
  const text = await res.text();
  try {
    return { status: res.status, data: text ? JSON.parse(text) : undefined };
  } catch {
    // Mis. proxy Vite membalas HTML saat engine mati.
    return { status: res.status, data: { error: `HTTP ${res.status}: respons bukan JSON` } as T };
  }
}

export const api = {
  listWorkflows: () => call<{ id: string; name: string | null }[]>('GET', '/workflows'),
  getWorkflow: (id: string) => call<Workflow>('GET', `/workflows/${encodeURIComponent(id)}`),
  listCredentials: (id: string) => call<{ credentials: CredentialInfo[] }>('GET', `/workflows/${encodeURIComponent(id)}/credentials`),
  saveWorkflow: (id: string, wf: Workflow) => call<Workflow | { errors: ValidationError[] }>('PUT', `/workflows/${encodeURIComponent(id)}`, wf),
  deleteWorkflow: (id: string) => call<void>('DELETE', `/workflows/${encodeURIComponent(id)}`),
  /** `input` = teks JSON mentah untuk Item awal. */
  run: (id: string, input: string, opts?: { async?: boolean }) =>
    call<Execution | { error?: string; errors?: ValidationError[] }>(
      'POST',
      `/workflows/${encodeURIComponent(id)}/run${opts?.async ? '?async=1' : ''}`,
      input,
    ),
  listExecutions: (workflowId: string) => call<ExecutionSummary[]>('GET', `/executions?workflowId=${encodeURIComponent(workflowId)}`),
  getExecution: (id: string) => call<Execution>('GET', `/executions/${encodeURIComponent(id)}`),
  deleteExecution: (id: string) => call<{ error?: string } | void>('DELETE', `/executions/${encodeURIComponent(id)}`),
  clearExecutions: (workflowId: string) =>
    call<{ deleted: number; error?: string }>('DELETE', `/executions?workflowId=${encodeURIComponent(workflowId)}`),
  approve: (id: string, d: Decision, opts?: { async?: boolean }) =>
    call<Execution | { error?: string }>('POST', `/executions/${encodeURIComponent(id)}/approve${opts?.async ? '?async=1' : ''}`, d),
  listSharedCredentials: () => call<{ credentials: CredentialInfo[] }>('GET', '/credentials'),
  listKnowledge: () => call<KnowledgeCollectionSummary[]>('GET', '/knowledge'),
  saveKnowledgeCollection: (
    collectionId: string,
    meta: { name: string; description?: string; embedding?: KnowledgeEmbeddingConfig },
  ) => call<KnowledgeCollectionSummary | { error?: string }>('PUT', `/knowledge/${encodeURIComponent(collectionId)}`, meta),
  deleteKnowledgeCollection: (collectionId: string) => call<void>('DELETE', `/knowledge/${encodeURIComponent(collectionId)}`),
  listKnowledgeDocs: (collectionId: string) => call<KnowledgeDocSummary[]>('GET', `/knowledge/${encodeURIComponent(collectionId)}/docs`),
  getKnowledgeDoc: (collectionId: string, docId: string) =>
    call<KnowledgeDocDetail>('GET', `/knowledge/${encodeURIComponent(collectionId)}/docs/${encodeURIComponent(docId)}`),
  saveKnowledgeDoc: (collectionId: string, docId: string, content: string) =>
    call<{ collection: string; docId: string; chunkCount: number; indexed: true } | { error?: string }>(
      'PUT',
      `/knowledge/${encodeURIComponent(collectionId)}/docs/${encodeURIComponent(docId)}`,
      { content },
    ),
  deleteKnowledgeDoc: (collectionId: string, docId: string) =>
    call<void>('DELETE', `/knowledge/${encodeURIComponent(collectionId)}/docs/${encodeURIComponent(docId)}`),
  searchKnowledge: (collectionId: string, query: string, topK = 5) =>
    call<KnowledgeSearchResult | { error?: string }>('POST', `/knowledge/${encodeURIComponent(collectionId)}/search`, { query, topK }),
};
