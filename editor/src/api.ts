import type { CredentialInfo, Decision, Execution, ExecutionSummary, ValidationError, Workflow } from './catalog.ts';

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
  run: (id: string, input: string) => call<Execution | { error?: string; errors?: ValidationError[] }>('POST', `/workflows/${encodeURIComponent(id)}/run`, input),
  listExecutions: (workflowId: string) => call<ExecutionSummary[]>('GET', `/executions?workflowId=${encodeURIComponent(workflowId)}`),
  getExecution: (id: string) => call<Execution>('GET', `/executions/${encodeURIComponent(id)}`),
  approve: (id: string, d: Decision) => call<Execution | { error?: string }>('POST', `/executions/${encodeURIComponent(id)}/approve`, d),
};
