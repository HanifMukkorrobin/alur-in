<script lang="ts">
  import type { CredentialInfo, Field, KnowledgeCollectionSummary } from '../catalog.ts';

  type Props = {
    field: Field;
    value: unknown;
    workflowId: string;
    workflows: { id: string; name: string | null }[];
    collections: KnowledgeCollectionSummary[];
    credentials: CredentialInfo[];
    onChange: (v: unknown) => void;
  };

  let { field, value, workflowId, workflows, collections, credentials, onChange }: Props = $props();

  const listId = $props.id();
  const initial = $derived(value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2));

  let text = $state('');
  let focused = $state(false);

  $effect(() => {
    if (!focused) text = initial;
  });

  function commit(raw: string) {
    if (raw === '' && field.optional) {
      onChange(undefined);
      return;
    }
    if (field.kind === 'number') {
      const trimmed = raw.trim();
      if (trimmed === '' && field.optional) {
        onChange(undefined);
        return;
      }
      const n = Number(trimmed);
      onChange(trimmed !== '' && Number.isFinite(n) ? n : raw);
      return;
    }
    if (field.kind !== 'json') {
      onChange(raw);
      return;
    }
    try {
      onChange(JSON.parse(raw));
    } catch {
      onChange(raw);
    }
  }

  const invalidJson = $derived.by(() => {
    if (field.kind !== 'json' || !field.strictJson || text.trim() === '') return false;
    try {
      JSON.parse(text);
      return false;
    } catch {
      return true;
    }
  });

  const credentialHint = $derived.by(() => {
    if (field.kind !== 'credential') return undefined;
    return credentials.length > 0
      ? `Kunci tersedia (${credentials.length}): ${credentials.map((c) => (c.scope === 'workflow' ? `${c.name}*` : c.name)).join(', ')}`
      : `Simpan kunci rahasia di workflows/${workflowId}.env atau workflows/.env (langsung aktif tanpa restart)`;
  });

  const inputClass =
    'mt-1.5 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-3 py-2 text-[13px] text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25';
</script>

<label class="block">
  <span class="flex items-center justify-between gap-2 text-[12px] font-bold text-ink">
    <span>{field.label}</span>
    {#if field.optional}
      <span class="rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold text-ink-muted">Opsional</span>
    {/if}
  </span>
  {#if field.kind === 'select'}
    <select value={String(value ?? '')} onchange={(e) => commit(e.currentTarget.value)} class={inputClass}>
      {#each field.options ?? [] as opt (opt)}
        <option value={opt}>{opt === '' ? '— Bawaan —' : opt}</option>
      {/each}
    </select>
  {:else if field.kind === 'workflow'}
    <select value={String(value ?? '')} onchange={(e) => commit(e.currentTarget.value)} class="{inputClass} font-mono text-[12px]">
      <option value="">— Pilih Alur Kerja Target —</option>
      {#each workflows as w (w.id)}
        <option value={w.id}>
          {w.name ? `${w.id} — ${w.name}` : w.id}{w.id === workflowId ? ' (alur ini)' : ''}
        </option>
      {/each}
    </select>
  {:else if field.kind === 'collection'}
    <input
      list={listId}
      value={text}
      onfocus={() => (focused = true)}
      oninput={(e) => (text = e.currentTarget.value)}
      onblur={() => {
        focused = false;
        commit(text);
      }}
      placeholder="Pilih atau tulis ID koleksi dokumen"
      class="{inputClass} font-mono text-[12px]"
    />
    <datalist id={listId}>
      {#each collections as c (c.id)}
        <option value={c.id}>{c.name} ({c.hasEmbedding ? 'Hybrid' : 'FTS5'})</option>
      {/each}
    </datalist>
  {:else if field.kind === 'number'}
    <input
      type="number"
      min={field.min}
      max={field.max}
      step={1}
      value={text}
      onfocus={() => (focused = true)}
      oninput={(e) => (text = e.currentTarget.value)}
      onblur={() => {
        focused = false;
        commit(text);
      }}
      class="{inputClass} font-mono text-[12px]"
    />
  {:else if field.kind === 'credential'}
    <input
      list={listId}
      value={text}
      onfocus={() => (focused = true)}
      oninput={(e) => (text = e.currentTarget.value)}
      onblur={() => {
        focused = false;
        commit(text);
      }}
      placeholder="mis. OPENAI_API_KEY"
      class="{inputClass} font-mono text-[12px]"
    />
    <datalist id={listId}>
      {#each credentials as c (c.name)}
        <option value={c.name}>
          {c.scope === 'workflow' ? `khusus ${workflowId}.env` : 'bersama (workflows/.env)'}
        </option>
      {/each}
    </datalist>
  {:else if field.kind === 'text'}
    <input
      value={text}
      onfocus={() => (focused = true)}
      oninput={(e) => (text = e.currentTarget.value)}
      onblur={() => {
        focused = false;
        commit(text);
      }}
      class="{inputClass} font-mono text-[12px]"
    />
  {:else}
    <textarea
      rows={field.kind === 'code' ? 9 : 4}
      value={text}
      onfocus={() => (focused = true)}
      oninput={(e) => (text = e.currentTarget.value)}
      onblur={() => {
        focused = false;
        commit(text);
      }}
      class="{inputClass} {field.kind === 'code' || field.kind === 'json' ? 'font-mono text-[12px]' : ''}"
    ></textarea>
  {/if}
  {#if invalidJson}
    <small class="mt-1 block text-[11px] font-semibold text-fail">Format JSON belum lengkap atau ada tanda kutip/koma yang kurang.</small>
  {/if}
  {#if credentialHint}
    <small class="mt-1 block font-mono text-[11px] text-ink-muted">{credentialHint}</small>
  {/if}
  {#if field.hint}
    <small class="mt-1 block text-[11px] leading-relaxed text-ink-muted">{field.hint}</small>
  {/if}
</label>
