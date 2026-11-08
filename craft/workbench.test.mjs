import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addCandidate, audit, compile, closure, luaString, readJSON, writeJSON, pairKey } from './core.mjs';
import { checkOutput, makeTask, qualifies, request } from './model.mjs';
import { patchMain } from './cli.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
function fixture() {
  return { version: 1, terms: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, en: id })),
    config: { seeds: ['a', 'b'], active: ['a', 'b', 'c', 'd', 'e'], rules: [], evidence: [] }, recipes: {}, receipts: {} };
}
function insert(s, a, b, result, status = 'approved') {
  addCandidate(s, { a, b, result }, 'test');
  const r = Object.values(s.recipes).find(r => pairKey(r.a, r.b) === pairKey(a, b) && r.result === result);
  r.status = status; return r;
}
test('closure requires both inputs, rejects isolated cycles, supports repeated inputs', () => {
  const s = fixture(); insert(s, 'a', 'b', 'c'); insert(s, 'c', 'd', 'e'); insert(s, 'e', 'e', 'd');
  assert.deepEqual(Object.keys(closure(s.config.seeds, Object.values(s.recipes)).depth).sort(), ['a', 'b', 'c']);
  const report = audit(s); assert.deepEqual(report.unreachable.sort(), ['d', 'e']);
  insert(s, 'c', 'c', 'd'); assert.equal(audit(s).errors.length, 0);
});
test('pair normalization, identity rejection, duplicate provenance, conflict protection', () => {
  const s = fixture(); insert(s, 'a', 'b', 'c');
  assert.equal(addCandidate(s, { a: 'b', b: 'a', result: 'c' }, 'second'), false);
  assert.equal(Object.values(s.recipes)[0].sources.length, 2);
  assert.throws(() => addCandidate(s, { a: 'a', b: 'b', result: 'a' }, 'test'), /Identity/);
  insert(s, 'b', 'a', 'd'); assert.ok(audit(s).errors.some(e => /Conflicting/.test(e)));
  assert.throws(() => compile(s), /Build blocked/);
});
test('compile publishes only approved, numeric zero survives, terminal semantics include either input', () => {
  const s = fixture(); s.config.active = ['a', 'b', 'c', 'd'];
  insert(s, 'a', 'b', 'c'); insert(s, 'c', 'c', 'd'); insert(s, 'b', 'c', 'a');
  insert(s, 'a', 'd', 'b', 'rejected');
  const files = compile(s); assert.equal(JSON.parse(files['manifest.json']).recipes.length, 3);
  assert.match(files['recipes.lua'], /\[2\]=0/);
  assert.deepEqual(JSON.parse(files['audit.json']).terminals, ['d']);
  assert.match(files['terms.lua'], /\[0\]=/); assert.match(files['recipes.lua'], /function M.hint/);
});
test('Lua escaping handles controls, quotes, unicode and slash without JSON unicode escapes', () => {
  assert.equal(luaString('中\n"\\\x01'), '"中\\010\\"\\\\\\001"');
});
test('blind prediction schema and quality gate require both reviews and current context', () => {
  const s = fixture(); const r = insert(s, 'a', 'b', 'c', 'unreviewed');
  const critique = { a_contributes: 4, b_contributes: 4, inferability: 3, consistency: 4, supported: true, rule: '', reasons: [] };
  r.reviews.critique = { data: critique, context_hash: 'now' };
  assert.equal(qualifies(r), false);
  r.reviews.predict = { data: { result: 'c', alternatives: [], reason: '' }, context_hash: 'now' };
  assert.equal(qualifies(r, 3, 'now'), true); assert.equal(qualifies(r, 3, 'old'), false);
  r.reviews.predict.data.alternatives = ['d']; assert.equal(qualifies(r), false);
  assert.throws(() => checkOutput(makeTask('predict', {}), { result: 'unknown', alternatives: [] }, s), /Unknown/);
});
test('Responses transport sends strict schema and retries HTTP 429, but not uncertain network failures', async () => {
  let count = 0;
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body); assert.equal(body.text.format.strict, true); assert.equal(body.store, false);
    count++;
    if (count === 1) return { ok: false, status: 429, headers: new Headers({ 'retry-after': '0.001' }) };
    return { ok: true, json: async () => ({ id: 'mock', status: 'completed', model: 'mock', output: [
      { content: [{ type: 'output_text', text: '{"result":null,"alternatives":[],"reason":"none"}' }] },
    ] }) };
  };
  const r = await request(makeTask('predict', {}), { model: 'mock', key: 'fake', fetchImpl });
  assert.equal(r.data.result, null); assert.equal(count, 2);
  let failures = 0;
  await assert.rejects(request(makeTask('predict', {}), { model: 'mock', key: 'fake', fetchImpl: async () => { failures++; throw Error('timeout'); } }), /No automatic retry/);
  assert.equal(failures, 1);
});
test('CLI import, offline planning/ingest, approvals and build are resumable and transactional', t => {
  const parent = path.resolve(here, '../build'); fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'craft-test-'));
  t.after(() => {
    if (!path.resolve(root).startsWith(parent + path.sep)) throw Error('Unsafe test cleanup path.');
    fs.rmSync(root, { recursive: true, force: true });
  });
  const project = path.join(root, 'project');
  const cli = (args, expected = 0) => {
    const r = spawnSync(process.execPath, [path.join(here, 'cli.mjs'), ...args, '--project', project], { encoding: 'utf8' });
    assert.equal(r.status, expected, r.stdout + r.stderr); return r;
  };
  cli(['init', '--words', path.join(here, 'examples/words.json'), '--seeds', 'fire,water,earth']);
  cli(['config', '--file', path.join(here, 'examples/config.json')]);
  cli(['import', '--file', path.join(here, 'examples/recipes.jsonl')]);
  cli(['import', '--file', path.join(here, 'examples/recipes.jsonl')]);
  let state = readJSON(path.join(project, 'state.json')); assert.equal(Object.keys(state.recipes).length, 4);
  assert.equal(Object.values(state.recipes).filter(r => r.status === 'approved').length, 0);
  const tasks = path.join(root, 'tasks.jsonl'); cli(['plan', '--kind', 'predict', '--out', tasks]);
  const planned = fs.readFileSync(tasks, 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(planned.length); assert.ok(planned.every(t => t.input.recipe === undefined && !JSON.stringify(t.input).includes('rationale')));
  const results = path.join(root, 'results.jsonl');
  fs.writeFileSync(results, JSON.stringify({ task_id: planned[0].id, data: { result: null, alternatives: [], reason: 'No clear result.' } }) + '\n');
  cli(['ingest', '--tasks', tasks, '--file', results]); cli(['ingest', '--tasks', tasks, '--file', results]);
  state = readJSON(path.join(project, 'state.json')); assert.equal(Object.keys(state.receipts).length, 1);
  cli(['run', '--tasks', tasks, '--model', 'fake'], 1);
  cli(['build', '--out', path.join(root, 'blocked')], 1); assert.equal(fs.existsSync(path.join(root, 'blocked')), false);
  cli(['review', '--ids', Object.keys(state.recipes).join(','), '--status', 'approved', '--reason', 'demo only']);
  cli(['audit']); cli(['build', '--out', path.join(root, 'lua')]);
  cli(['build', '--out', path.join(root, 'lua')], 1);
  cli(['ingest', '--tasks', tasks, '--file', results], 1); // stale context after approval
  const before = fs.readFileSync(path.join(project, 'state.json'), 'utf8');
  const bad = path.join(root, 'bad.jsonl'); fs.writeFileSync(bad, JSON.stringify({ id: Object.keys(state.recipes)[0], decision: 'rejected', reason: '' }));
  cli(['review', '--file', bad], 1); assert.equal(fs.readFileSync(path.join(project, 'state.json'), 'utf8'), before);
  const binary = path.join(root, 'old.bin'); fs.writeFileSync(binary, Buffer.alloc(2));
  cli(['import', '--binary', binary], 1);
});
test('patcher requires known layout, preserves failure guard and replaces hardcoded seeds', () => {
  const text = `local combinationData = require("combinations_base64")
-- ==================== Combination database ====================
local function combine(a, b)
 return readUInt16LE(pair_index(a, b) * 2)
end
for _, id in ipairs({'pyro', 'hydro'}) do
 local index = index_of[id]
 if index ~= nil then UNLOCK_SEED[#UNLOCK_SEED + 1] = index end
end
if not terms[resultKey] then return nil end
MergeGame.unlock(resultKey, "merge")`;
  const patched = patchMain(text); assert.match(patched, /recipeDB.combine/); assert.match(patched, /ipairs\(recipeDB.seeds\)/);
  assert.ok(!patched.includes('readUInt16LE')); assert.throws(() => patchMain(patched), /Unsupported/);
});
