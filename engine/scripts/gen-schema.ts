import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { Workflow } from '../src/schema.ts';

// Kontrak lintas bahasa (ADR 0001). Jalankan ulang setiap src/schema.ts berubah.
const out = path.resolve(import.meta.dirname, '../../schema/workflow.schema.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(z.toJSONSchema(Workflow, { io: 'input' }), null, 2) + '\n');
console.log(`ditulis: ${out}`);
