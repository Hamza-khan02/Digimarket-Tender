/** Writes the OpenAPI 3.1 document (built from the route zod schemas) to docs/openapi.json. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_VERSION, createApp } from '../src/app.js';
import { buildOpenApi } from '../src/core/http/route-builder.js';

createApp({ bridge: {}, orchestrator: { status: () => ({}) } }); // registers every route
const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/openapi.json');
await fs.writeFile(target, `${JSON.stringify(buildOpenApi({ version: API_VERSION }), null, 2)}\n`);
console.log(`wrote ${target}`);
process.exit(0);
