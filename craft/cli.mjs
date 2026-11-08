#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SEEDS, hash, pairKey, readJSON, writeJSON, atomicWrite, readLines, validateTerms,
  addCandidate, activeRecipes, closure, audit, compile } from './core.mjs';
import { makeTask, contextFor, checkOutput, qualifies, request } from './model.mjs';

const HELP = `Teyvat recipe workbench (Node >=22, no dependencies)
  init        --words assets/words.json [--seeds pyro,hydro,...]
  import      --file recipes.jsonl | --base-rule-js js/base_rule_generator.js
              | --matrix old.json | --binary old.bin --term-order runtime-order.json
  select      --limit 150 [--tags element,enemy] | --ids selection.json
  config      --out config.json | --file config.json | --rules-file rules.json
  plan        --kind propose|critique|predict [--limit 20] [--batch 5] [--out tasks.jsonl]
  run         --tasks tasks.jsonl --model MODEL --execute [--limit 10] [--concurrency 2]
  ingest      --tasks tasks.jsonl --file results.jsonl
  review      --out review.jsonl [--limit 100]
              | --ids ID,ID --status approved|rejected|unreviewed --reason TEXT
              | --file decisions.jsonl | --qualified --reason TEXT
  audit       [--out report.json]
  build       [--out build/craft] [--max-bytes 20000000]
  patch-main  --input lua/main_thomas.lua --out build/craft/main.lua
All commands accept --project workbench. No API call occurs without run --execute.
Offline result format: {"task_id":"...","data":{...}} (one per line).
Run craft/README.md's walkthrough before publishing a build.`;

export function parseArgs(argv) {
  const [command = 'help', ...args] = argv, opts = {};
  const bools = new Set(['execute', 'qualified']);
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) throw Error(`Expected option, got ${args[i]}`);
    const key = args[i].slice(2);
    if (Object.hasOwn(opts, key)) throw Error(`Repeated option: --${key}`);
    if (bools.has(key)) opts[key] = true;
    else { if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error(`Missing value: --${key}`); opts[key] = args[++i]; }
  }
  const allowed = {
    init: ['words', 'seeds'], import: ['file', 'base-rule-js', 'matrix', 'binary', 'term-order'],
    select: ['limit', 'tags', 'ids'], config: ['out', 'file', 'rules-file'],
    plan: ['kind', 'limit', 'batch', 'out'], run: ['tasks', 'model', 'execute', 'limit', 'concurrency', 'max-output', 'timeout', 'retries', 'base-url'],
    ingest: ['tasks', 'file'], review: ['out', 'limit', 'ids', 'status', 'reason', 'file', 'qualified', 'min-score'],
    audit: ['out'], build: ['out', 'max-bytes'], 'patch-main': ['input', 'out'], help: [],
  };
  if (!allowed[command]) throw Error(`Unknown command: ${command}`);
  for (const key of Object.keys(opts)) if (key !== 'project' && !allowed[command].includes(key)) throw Error(`Unknown option: --${key}`);
  return { command, opts };
}
function integer(value, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw Error(`Expected integer in [${min},${max}]: ${value}`);
  return n;
}
function required(opts, key) { if (!opts[key]) throw Error(`Missing --${key}`); return opts[key]; }
function oneOf(opts, keys) { if (keys.filter(k => opts[k] !== undefined).length !== 1) throw Error(`Choose exactly one of: ${keys.map(k => '--' + k).join(', ')}`); }
function validateConfig(config, terms) {
  const ids = validateTerms(terms);
  if (!Array.isArray(config.active) || !Array.isArray(config.seeds) || !config.seeds.length ||
    new Set(config.active).size !== config.active.length || new Set(config.seeds).size !== config.seeds.length) throw Error('Invalid/duplicate active or seed IDs.');
  for (const id of [...config.active, ...config.seeds]) if (!ids.has(id)) throw Error(`Unknown configured ID: ${id}`);
  if (config.seeds.some(id => !config.active.includes(id))) throw Error('Active terms must include all seeds.');
  const seen = new Set();
  for (const k of ['rules', 'evidence']) {
    if (!Array.isArray(config[k])) throw Error(`config.${k} must be an array.`);
    for (const e of config[k]) {
      if (!e || typeof e.id !== 'string' || !e.id || seen.has(e.id) || typeof e.text !== 'string' || !e.text.trim()) throw Error(`Invalid/duplicate ${k} entry.`);
      if (k === 'evidence' && (typeof e.source !== 'string' || !e.source.trim())) throw Error('Evidence requires a source URL or local citation.');
      seen.add(e.id);
    }
  }
}
function load(project) {
  const state = readJSON(path.join(project, 'state.json'));
  if (state.version !== 1) throw Error('Unsupported project version.');
  validateConfig(state.config, state.terms);
  return state;
}
function save(project, state) { writeJSON(path.join(project, 'state.json'), state); }
function emitLines(file, rows) { atomicWrite(file, rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '')); }
function fingerprint(state) {
  return hash({ config: state.config, terms: state.terms.filter(t => state.config.active.includes(t.id)),
    approved: activeRecipes(state).map(({ a, b, result, rule }) => ({ a, b, result, rule })).sort((a, b) => pairKey(a.a, a.b).localeCompare(pairKey(b.a, b.b))) });
}
function validateTask(task, state) {
  const { id, ...rest } = task;
  if (id !== hash(rest) || !['propose', 'critique', 'predict'].includes(task.kind)) throw Error('Invalid or edited task; regenerate plan.');
  if (task.context_hash !== fingerprint(state)) throw Error('Task context is stale after vocabulary/rule/approved-recipe changes; regenerate plan.');
  if (task.recipe_id) {
    const r = state.recipes[task.recipe_id];
    if (!r || task.recipe_hash !== hash([r.a, r.b, r.result, r.rule, r.evidence])) throw Error('Stale recipe task.');
  }
}
function applyResult(state, task, result) {
  validateTask(task, state); checkOutput(task, result.data, state);
  const receipt = { task_id: task.id, context_hash: task.context_hash, ...result, at: new Date().toISOString() };
  if (task.kind === 'propose') {
    const considered = new Set(task.input.considered.map(r => JSON.stringify([pairKey(r.a, r.b), r.result])));
    for (const r of result.data.recipes) {
      if (considered.has(JSON.stringify([pairKey(r.a, r.b), r.result]))) throw Error('Model repeated an already considered recipe.');
    }
    for (const r of result.data.recipes) addCandidate(state, r, `task:${task.id}`);
  } else state.recipes[task.recipe_id].reviews[task.kind] = receipt;
  state.receipts[task.id] = receipt;
}

export function patchMain(text) {
  const markers = [
    /local combinationData = require\("combinations_base64"\)/g,
    /-- ==================== Combination database ====================[\s\S]*?local function combine\(a, b\)\s*return readUInt16LE\(pair_index\(a, b\) \* 2\)\s*end/g,
    /for _, id in ipairs\(\{[^\n]+\}\) do\s*local index = index_of\[id\]\s*if index ~= nil then UNLOCK_SEED\[#UNLOCK_SEED \+ 1\] = index end\s*end/g,
  ];
  for (const re of markers) if ([...text.matchAll(re)].length !== 1) throw Error('Unsupported main.lua layout; no output written. See integration instructions.');
  if (!/if not terms\[resultKey\] then[\s\S]*?return nil[\s\S]*?end[\s\S]*?MergeGame\.unlock\(resultKey/.test(text)) throw Error('Cannot verify failure guard before consuming ingredients.');
  text = text.replace(markers[0], 'local recipeDB = require("recipes")');
  text = text.replace(markers[1], '-- Sparse recipe database; nil means failure.\nlocal function combine(a, b)\n    return recipeDB.combine(a, b)\nend');
  text = text.replace(markers[2], 'for _, index in ipairs(recipeDB.seeds) do\n  UNLOCK_SEED[#UNLOCK_SEED + 1] = index\nend');
  return text.replace('log(string.format("[MERGE] invalid result index=%s a=%s b=%s",', 'log(string.format("[MERGE_FAIL] result=%s a=%s b=%s",');
}

export async function main(argv = process.argv.slice(2)) {
  const { command, opts: o } = parseArgs(argv);
  if (command === 'help') { console.log(HELP); return; }
  const project = path.resolve(o.project ?? 'workbench');
  fs.mkdirSync(project, { recursive: true });
  // Exclusive single-writer lock. Fail instead of overwriting another command's work.
  const lock = path.join(project, '.lock'); let handle;
  try { handle = fs.openSync(lock, 'wx'); fs.writeSync(handle, String(process.pid)); }
  catch { throw Error(`Project is locked: ${lock}. If a prior process crashed, verify it has stopped before removing the lock.`); }
  try {
    if (command === 'init') {
      if (fs.existsSync(path.join(project, 'state.json'))) throw Error('Project exists; refusing to overwrite.');
      const terms = readJSON(o.words ?? 'assets/words.json'); validateTerms(terms);
      const seeds = o.seeds ? o.seeds.split(',') : SEEDS;
      const config = { seeds, active: [...seeds], rules: [], evidence: [] }; validateConfig(config, terms);
      save(project, { version: 1, config, terms, recipes: {}, receipts: {} });
      console.log(`Initialized ${terms.length} source terms; ${seeds.length} active seeds. No recipes approved.`); return;
    }
    const state = load(project);
    if (command === 'config') {
      oneOf(o, ['file', 'out', 'rules-file']);
      if (o.out) writeJSON(o.out, state.config);
      else {
        const config = o.file ? readJSON(o.file) : { ...state.config, ...readJSON(o['rules-file']) };
        if (o['rules-file'] && (Object.keys(readJSON(o['rules-file'])).some(k => !['rules', 'evidence'].includes(k)))) throw Error('Rules file may contain only rules and evidence.');
        validateConfig(config, state.terms); state.config = config; save(project, state);
      }
    } else if (command === 'import') {
      oneOf(o, ['file', 'base-rule-js', 'matrix', 'binary']);
      const sourcePath = o.file ?? o['base-rule-js'] ?? o.matrix ?? o.binary;
      const source = `legacy:${path.relative(process.cwd(), path.resolve(sourcePath))}`;
      const errors = []; let added = 0, duplicate = 0, skipped = 0;
      const add = r => { try { if (addCandidate(state, r, source)) added++; else duplicate++; } catch (e) { skipped++; if (errors.length < 30) errors.push({ recipe: r, error: e.message }); } };
      if (o.file) {
        const rows = o.file.endsWith('.jsonl') ? readLines(o.file) : readJSON(o.file);
        if (!Array.isArray(rows)) throw Error('Import expects JSON array or JSONL.');
        for (const row of rows) for (const r of row.recipes ?? [row]) add(r);
      } else if (o['base-rule-js']) {
        // Extract literal calls only; NEVER execute a legacy generator or its API calls.
        const text = fs.readFileSync(o['base-rule-js'], 'utf8');
        for (const match of text.matchAll(/^\s*addRule\(\s*(['"])([^'"\n]+)\1\s*,\s*(['"])([^'"\n]+)\3\s*,\s*(['"])([^'"\n]+)\5\s*\);?\s*$/gm)) {
          add({ a: match[2], b: match[4], result: match[6], rule: 'legacy-manual' });
        }
      } else {
        // Binary/runtime indices must NEVER be interpreted as global words.json indices.
        const order = o.binary ? readJSON(required(o, 'term-order')) : state.terms.map(t => t.id);
        if (!Array.isArray(order) || order.some(id => typeof id !== 'string') || new Set(order).size !== order.length || order.some(id => !state.terms.some(t => t.id === id))) throw Error('Invalid term order: expected unique known string IDs.');
        const n = order.length, data = o.binary ? fs.readFileSync(o.binary) : readJSON(o.matrix);
        if (o.binary && data.length !== n * (n + 1)) throw Error('Binary length does not match explicit term order.');
        if (o.matrix && (!Array.isArray(data) || data.length !== n || data.some(row => !Array.isArray(row) || row.length !== n))) throw Error('Matrix dimensions must match full source vocabulary.');
        for (let a = 0; a < n; a++) for (let b = a; b < n; b++) {
          const result = o.binary ? data.readUInt16LE((a * n - a * (a + 1) / 2 + b) * 2) : data[a][b];
          if (o.matrix && data[a][b] !== data[b][a]) throw Error(`Asymmetric matrix at ${a},${b}; resolve before importing.`);
          if (result === -1 || result === null || result === 65535) continue;
          if (!Number.isInteger(result) || result < 0 || result >= n) throw Error(`Invalid result at ${a},${b}: ${result}`);
          add({ a: order[a], b: order[b], result: order[result], rule: 'legacy-unclassified' });
        }
      }
      save(project, state); writeJSON(path.join(project, 'last-import.json'), { added, duplicate, skipped, examples: errors });
      console.log(JSON.stringify({ added, duplicate, skipped, status: 'unreviewed' }));
    } else if (command === 'select') {
      if (o.ids) {
        if (o.limit || o.tags) throw Error('--ids cannot be combined with --limit/--tags.');
        const ids = readJSON(o.ids);
        if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw Error('--ids must contain an array of string IDs.');
        state.config.active = [...new Set([...state.config.seeds, ...ids])];
      } else {
        const limit = integer(o.limit, 150, state.config.seeds.length);
        const recipes = Object.values(state.recipes).filter(r => r.status !== 'rejected');
        const { depth, parents } = closure(state.config.seeds, recipes);
        const tags = o.tags?.split(','); const terms = new Map(state.terms.map(t => [t.id, t]));
        const selected = new Set(state.config.seeds);
        const targets = Object.keys(depth).sort((a, b) => depth[a] - depth[b] || a.localeCompare(b));
        for (const id of targets) {
          if (tags && !(terms.get(id).tags ?? terms.get(id).labels ?? []).some(t => tags.includes(t))) continue;
          const needed = new Set();
          const stack = [id];
          while (stack.length) {
            const x = stack.pop(); if (selected.has(x) || needed.has(x)) continue; needed.add(x);
            const r = state.recipes[parents[x]]; if (r) stack.push(r.a, r.b);
          }
          if (selected.size + needed.size <= limit) for (const x of needed) selected.add(x);
        }
        state.config.active = [...selected];
      }
      validateConfig(state.config, state.terms); save(project, state);
      writeJSON(path.join(project, 'selection.json'), state.config.active);
      console.log(`Selected ${state.config.active.length} terms. Provisional selection uses candidate reachability, not quality approval.`);
    } else if (command === 'plan') {
      const kind = required(o, 'kind'); if (!['propose', 'critique', 'predict'].includes(kind)) throw Error('Unknown task kind.');
      const limit = integer(o.limit, 20), batch = integer(o.batch, 5, 1, 10);
      if (state.config.active.length > 300) throw Error('Model plans are capped at 300 active terms; select a smaller coherent slice.');
      const context = contextFor(state), context_hash = fingerprint(state), tasks = [];
      const candidates = activeRecipes(state, Object.values(state.recipes).filter(r => r.status === 'unreviewed'));
      if (kind === 'propose') {
        const targets = state.config.active.filter(id => !state.config.seeds.includes(id) && !activeRecipes(state).some(r => r.result === id));
        const considered = activeRecipes(state, Object.values(state.recipes)).map(({ a, b, result }) => ({ a, b, result }));
        for (let i = 0; i < targets.length; i += batch) {
          const task = makeTask(kind, { ...context, targets: targets.slice(i, i + batch), considered }, { context_hash });
          if (!state.receipts[task.id]) tasks.push(task);
          if (tasks.length >= limit) break;
        }
      } else {
        for (const r of candidates) {
          const ctx = { ...context, established_examples: context.established_examples.filter(e => pairKey(e.a, e.b) !== pairKey(r.a, r.b)) };
          const input = kind === 'predict' ? { ...ctx, ingredients: [r.a, r.b] }
            : { ...ctx, recipe: { a: r.a, b: r.b, result: r.result, rule: r.rule, evidence: r.evidence } };
          const task = makeTask(kind, input, { context_hash, recipe_id: r.id, recipe_hash: hash([r.a, r.b, r.result, r.rule, r.evidence]) });
          if (!state.receipts[task.id]) tasks.push(task);
          if (tasks.length >= limit) break;
        }
      }
      const out = o.out ?? path.join(project, `${kind}-tasks.jsonl`); emitLines(out, tasks);
      console.log(`${tasks.length} ${kind} tasks written to ${out}. No API calls made.`);
    } else if (command === 'run' || command === 'ingest') {
      const tasks = readLines(required(o, 'tasks')); const byId = new Map();
      for (const task of tasks) { validateTask(task, state); if (byId.has(task.id)) throw Error('Duplicate task IDs.'); byId.set(task.id, task); }
      if (command === 'ingest') {
        const results = readLines(required(o, 'file'));
        // Transactional ingest: validate the whole file before saving anything.
        for (const row of results) {
          const task = byId.get(row.task_id); if (!task) throw Error(`Unknown task: ${row.task_id}`);
          if (!state.receipts[task.id]) applyResult(state, task, { data: row.data, model: 'offline', usage: {} });
        }
        save(project, state); console.log('Validated results ingested; suggestions remain unreviewed.');
      } else {
        if (!o.execute) throw Error('Paid API calls require --execute. Use plan/ingest for offline operation.');
        const model = required(o, 'model'), key = process.env.OPENAI_API_KEY;
        if (!key) throw Error('Set OPENAI_API_KEY in your environment.');
        const pending = tasks.filter(t => !state.receipts[t.id]).slice(0, integer(o.limit, 10));
        const maxOutput = integer(o['max-output'], 5000), timeout = integer(o.timeout, 120000, 1000, 300000), retries = integer(o.retries, 2, 0, 5);
        if (o['base-url'] && !/^https:\/\//.test(o['base-url']) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(o['base-url'])) throw Error('Base URL must use HTTPS or localhost.');
        const concurrency = integer(o.concurrency, 2, 1, 8);
        const perform = async task => {
          console.log(`Running ${task.kind} ${task.id} (${model})`);
          // Save raw receipt before ingestion, so malformed replies can be inspected without another charge.
          const receiptPath = path.join(project, 'responses', task.id + '.json');
          let result;
          if (fs.existsSync(receiptPath)) {
            result = readJSON(receiptPath);
            if (result.task_id !== task.id) throw Error('Cached response task ID mismatch.');
          } else {
            result = await request(task, { model, key, maxOutput, timeout, retries, baseURL: o['base-url'] });
            writeJSON(receiptPath, { task_id: task.id, ...result });
          }
          // These synchronous mutations execute serially even when fetches are concurrent.
          applyResult(state, task, result); save(project, state);
        };
        for (let i = 0; i < pending.length; i += concurrency) {
          const settled = await Promise.allSettled(pending.slice(i, i + concurrency).map(perform));
          const errors = settled.filter(r => r.status === 'rejected').map(r => r.reason.message);
          if (errors.length) throw Error(errors.join('\n'));
        }
        console.log(`Completed ${pending.length} requests. Completed task IDs are skipped on rerun.`);
      }
    } else if (command === 'review') {
      oneOf(o, ['out', 'ids', 'file', 'qualified']);
      if (o.out) {
        emitLines(o.out, activeRecipes(state, Object.values(state.recipes)).slice(0, integer(o.limit, 100)).map(r => ({
          ...r, qualified: qualifies(r, 3, fingerprint(state)), decision: '', reason: '',
        }))); console.log('Review JSONL exported; fill decision and reason, then review --file.');
      } else {
        let decisions;
        if (o.file) decisions = readLines(o.file).filter(r => r.decision).map(r => ({ id: r.id, status: r.decision, reason: r.reason }));
        else {
          const reason = required(o, 'reason');
          const currentHash = fingerprint(state);
          const ids = o.qualified ? activeRecipes(state, Object.values(state.recipes).filter(r => r.status === 'unreviewed' && qualifies(r, integer(o['min-score'], 3, 0, 4), currentHash))).map(r => r.id) : o.ids.split(',');
          decisions = ids.map(id => ({ id, status: o.qualified ? 'approved' : required(o, 'status'), reason }));
        }
        const seen = new Set();
        for (const d of decisions) {
          const r = state.recipes[d.id];
          if (!r || seen.has(d.id) || !['approved', 'rejected', 'unreviewed'].includes(d.status) || typeof d.reason !== 'string' || !d.reason.trim()) throw Error(`Invalid decision: ${d.id}`);
          seen.add(d.id); r.history.push({ from: r.status, to: d.status, reason: d.reason, at: new Date().toISOString() }); r.status = d.status;
        }
        // Conflicting approvals must be resolved in the same decision batch.
        const pairs = new Map();
        for (const r of Object.values(state.recipes).filter(r => r.status === 'approved')) {
          const k = pairKey(r.a, r.b); if (pairs.has(k)) throw Error(`Conflicting approved pair ${r.a} + ${r.b}; reject one in this batch.`); pairs.set(k, r.result);
        }
        save(project, state); console.log(`Recorded ${decisions.length} decisions.`);
      }
    } else if (command === 'audit') {
      const report = audit(state); writeJSON(o.out ?? path.join(project, 'audit.json'), report);
      const { depth, parents, ...summary } = report; console.log(JSON.stringify(summary, null, 2));
      if (report.errors.length) process.exitCode = 1;
    } else if (command === 'build') {
      const out = path.resolve(o.out ?? 'build/craft'), files = compile(state);
      const bytes = Object.values(files).reduce((n, text) => n + Buffer.byteLength(text), 0);
      if (bytes > integer(o['max-bytes'], 20000000)) throw Error(`Generated files exceed byte budget: ${bytes}`);
      if (fs.existsSync(out) && fs.readdirSync(out).length) throw Error('Build output must be absent or empty; use a new directory to preserve prior builds.');
      for (const [name, text] of Object.entries(files)) atomicWrite(path.join(out, name), text);
      console.log(`Built ${files['manifest.json'].length} manifest characters; ${bytes} total bytes in ${out}. Original Lua files unchanged.`);
    } else if (command === 'patch-main') {
      const input = path.resolve(required(o, 'input')), out = path.resolve(required(o, 'out'));
      if (out === input || fs.existsSync(out)) throw Error('Output must be a new file, distinct from input.');
      atomicWrite(out, patchMain(fs.readFileSync(input, 'utf8'))); console.log(`Created ${out}. Import beside generated terms.lua and recipes.lua; test in Miliastra.`);
    }
  } finally { fs.closeSync(handle); fs.unlinkSync(lock); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
