// language: JavaScript (Node, ESM), file: tools/prepare.mjs
// Copies the browser ES modules into .verify/ as .mjs so Node can import them
// directly (a .js file without package.json "type":"module" is treated as
// CommonJS by Node, even though the browser loads it as a module).
// Import specifiers are rewritten for the flat .verify/ layout.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.join(root, '.verify');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const files = [
  ['src/data/gridData.js', 'gridData.mjs'],
  ['src/graph/Graph.js', 'Graph.mjs'],
  ['src/graph/gridEngine.js', 'gridEngine.mjs'],
];

for (const [from, to] of files) {
  let code = fs.readFileSync(path.join(root, from), 'utf8');
  code = code
    .replace(/from '\.\/Graph\.js'/g, "from './Graph.mjs'")
    .replace(/from '\.\.\/data\/gridData\.js'/g, "from './gridData.mjs'");
  fs.writeFileSync(path.join(out, to), code);
}

console.log(`prepared ${files.length} modules in .verify/`);
