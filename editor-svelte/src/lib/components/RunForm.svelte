<script lang="ts">
  import type { RunField } from '../catalog.ts';

  type Props = {
    fields: RunField[];
    runInput: string;
    setRunInput: (v: string) => void;
  };

  let { fields, runInput, setRunInput }: Props = $props();

  const values = $derived.by(() => {
    let parsed: Record<string, unknown> = {};
    try {
      const p = JSON.parse(runInput || '{}');
      if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p;
    } catch {
      // JSON lama tidak valid: mulai dari form kosong.
    }
    return Object.fromEntries(fields.map((f) => [f.name, parsed[f.name] ?? '']));
  });

  const normalized = $derived(JSON.stringify(values, null, 2));

  $effect(() => {
    if (normalized !== runInput) setRunInput(normalized);
  });

  function setField(name: string, v: string) {
    setRunInput(JSON.stringify({ ...values, [name]: v }, null, 2));
  }

  const inputClass =
    'mt-1.5 w-full rounded-[8px] border border-border-strong bg-surface-subtle px-3 py-2 text-[13px] text-ink transition-all focus:border-transit focus:bg-surface focus:outline-none focus:ring-2 focus:ring-transit/25';
</script>

<div class="space-y-3">
  {#each fields as f (f.name)}
    <label class="block">
      <span class="text-[12px] font-bold text-ink">{f.label || f.name}</span>
      {#if f.kind === 'textarea'}
        <textarea
          rows={5}
          value={String(values[f.name] ?? '')}
          oninput={(e) => setField(f.name, e.currentTarget.value)}
          placeholder={`Isi ${f.label || f.name}…`}
          class={inputClass}
        ></textarea>
      {:else}
        <input
          value={String(values[f.name] ?? '')}
          oninput={(e) => setField(f.name, e.currentTarget.value)}
          placeholder={`Isi ${f.label || f.name}…`}
          class={inputClass}
        />
      {/if}
    </label>
  {/each}
  <small class="block text-[11px] text-ink-muted">Isian form ini otomatis dikirim sebagai data awal saat Anda menekan Jalankan.</small>
</div>
