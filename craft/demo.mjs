// Offline end-to-end demo. Approvals below apply ONLY to the fictional demo.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main } from './cli.mjs';
import { readJSON } from './core.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] ?? 'build/craft-demo');
if (fs.existsSync(root)) throw Error('Choose a new demo directory; existing files are preserved.');
const project = path.join(root, 'project');
const cmd = args => main([...args, '--project', project]);
await cmd(['init', '--words', path.join(here, 'examples/words.json'), '--seeds', 'fire,water,earth']);
await cmd(['config', '--file', path.join(here, 'examples/config.json')]);
await cmd(['import', '--file', path.join(here, 'examples/recipes.jsonl')]);
const ids = Object.keys(readJSON(path.join(project, 'state.json')).recipes).join(',');
await cmd(['review', '--ids', ids, '--status', 'approved', '--reason', 'Explicit fictional demo conventions; not project recipe approvals.']);
await cmd(['audit']);
await cmd(['build', '--out', path.join(root, 'lua')]);
console.log(`Offline demo complete: ${root}`);
