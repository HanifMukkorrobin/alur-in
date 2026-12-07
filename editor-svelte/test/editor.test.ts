import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG, NODE_TYPES, summarizeParams, workflowShape, type Workflow } from '../src/lib/catalog.ts';
import { LUCIDE_SUBSET } from '../src/lib/icons.ts';

const rootDir = path.resolve(import.meta.dirname, '../..');
const editorSrcDir = path.resolve(import.meta.dirname, '../src');

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.svelte')) out.push(full);
  }
  return out;
}

test('kontrak 4-titik: seluruh jenis Node dan parameter di workflow.schema.json selaras dengan editor-svelte/src/lib/catalog.ts', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(rootDir, 'schema/workflow.schema.json'), 'utf8')) as {
    properties: {
      nodes: {
        items: {
          oneOf: {
            properties: {
              type: { const: string };
              params: { properties: Record<string, unknown> };
            };
          }[];
        };
      };
    };
  };

  const schemaNodes = schema.properties.nodes.items.oneOf;
  const schemaTypes = schemaNodes.map((n) => n.properties.type.const).sort();
  assert.deepEqual([...NODE_TYPES].sort(), schemaTypes, 'daftar NodeType di catalog.ts wajib sama dengan workflow.schema.json');

  for (const entry of schemaNodes) {
    const type = entry.properties.type.const as keyof typeof CATALOG;
    const schemaParamKeys = Object.keys(entry.properties.params.properties).sort();
    const editorFieldKeys = CATALOG[type].fields.map((f) => f.key).sort();
    assert.deepEqual(editorFieldKeys, schemaParamKeys, `parameter Node "${type}" di catalog.ts harus cocok dengan schema`);
  }
});

test('subset ikon Lucide memuat semua ikon yang dipakai di editor-svelte/src dan cocok dengan koleksi resmi', () => {
  const official = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, '../node_modules/@iconify-json/lucide/icons.json'), 'utf8'),
  ) as { icons: Record<string, { body: string }>; aliases?: Record<string, { parent: string }> };

  const used = new Set<string>();
  for (const file of collectFiles(editorSrcDir)) {
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(/lucide:([a-z0-9-]+)/g)) {
      used.add(match[1]);
    }
  }

  assert.ok(used.size > 0);
  for (const name of used) {
    assert.ok(name in LUCIDE_SUBSET.icons, `ikon "lucide:${name}" dipakai di kode tetapi belum didaftarkan di icons.ts`);
    const subsetBody = (LUCIDE_SUBSET.icons as Record<string, { body: string }>)[name].body;
    const parent = official.aliases?.[name]?.parent;
    const expectedBody = official.icons[name]?.body ?? (parent ? official.icons[parent]?.body : undefined);
    assert.equal(subsetBody, expectedBody, `path SVG ikon "lucide:${name}" harus identik dengan @iconify-json/lucide`);
  }
});

test('workflowShape mengabaikan posisi & nama, serta summarizeParams mencakup seluruh NodeType', () => {
  const wf1: Workflow = {
    name: 'Satu',
    nodes: [{ id: 'a', type: 'manualTrigger', params: { b: 1, a: 2 }, position: { x: 10, y: 20 } }],
    connections: [{ from: 'a', output: 'main', to: 'b' }],
  };
  const wf2: Workflow = {
    name: 'Dua (digeser)',
    nodes: [{ id: 'a', type: 'manualTrigger', params: { a: 2, b: 1 }, position: { x: 500, y: 800 } }],
    connections: [{ from: 'a', output: 'main', to: 'b' }],
  };
  assert.equal(workflowShape(wf1), workflowShape(wf2));

  for (const type of NODE_TYPES) {
    const res = summarizeParams(type, CATALOG[type].defaults, 'contoh-alur');
    assert.ok(res.text.length > 0, `ringkasan untuk ${type} tidak boleh kosong`);
  }
});
