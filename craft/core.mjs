import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SEEDS = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical', 'slime', 'hilichurl'];
export const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
export const pairKey = (a, b) => JSON.stringify([a, b].sort());
export const recipeId = r => hash([[r.a, r.b].sort(), r.result]);
export function readJSON(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
export function writeJSON(file, value) { atomicWrite(file, JSON.stringify(value, null, 2) + '\n'); }
export function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try { fs.writeFileSync(temp, content, 'utf8'); fs.renameSync(temp, file); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
export function readLines(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line)]; } catch { throw Error(`${file}:${i + 1}: invalid JSON`); }
  });
}
export function validateTerms(terms) {
  if (!Array.isArray(terms) || !terms.length) throw Error('Terms must be a nonempty JSON array.');
  const ids = new Set();
  for (const t of terms) {
    if (typeof t.id !== 'string' || !t.id || ids.has(t.id)) throw Error(`Missing/duplicate term ID: ${t.id}`);
    ids.add(t.id);
  }
  return ids;
}
export function validateRecipe(r, ids) {
  for (const k of ['a', 'b', 'result']) if (!ids.has(r[k])) throw Error(`Unknown ${k}: ${r[k]}`);
  if (r.result === r.a || r.result === r.b) throw Error('Identity recipe: result equals an input.');
}
const termIdCache = new WeakMap();
export function addCandidate(state, raw, source) {
  const r = { ...raw, result: raw.result ?? raw.target };
  if (!termIdCache.has(state)) termIdCache.set(state, validateTerms(state.terms));
  validateRecipe(r, termIdCache.get(state));
  [r.a, r.b] = [r.a, r.b].sort();
  const id = recipeId(r);
  const old = state.recipes[id];
  if (old) {
    if (!old.sources.includes(source)) old.sources.push(source);
    return false;
  }
  state.recipes[id] = {
    id, a: r.a, b: r.b, result: r.result,
    rule: typeof r.rule === 'string' ? r.rule : (r.relation ?? 'unclassified'),
    rationale: r.rationale ?? '', evidence: r.evidence ?? [],
    status: 'unreviewed', sources: [source], reviews: {}, history: [],
  };
  return true;
}
export function approved(state) { return Object.values(state.recipes).filter(r => r.status === 'approved'); }
export function activeRecipes(state, recipes = approved(state)) {
  const active = new Set(state.config.active);
  return recipes.filter(r => [r.a, r.b, r.result].every(id => active.has(id)));
}
// Hypergraph closure: an edge fires only when BOTH inputs were reached.
// Layer snapshots guarantee parents always have strictly lower depth.
export function closure(seeds, recipes) {
  const depth = Object.fromEntries(seeds.map(id => [id, 0]));
  const parents = {};
  for (let layer = 1; ; layer++) {
    const pending = new Map();
    for (const r of recipes) {
      if (depth[r.result] !== undefined || depth[r.a] === undefined || depth[r.b] === undefined) continue;
      const old = pending.get(r.result);
      if (!old || r.id < old.id) pending.set(r.result, r);
    }
    if (!pending.size) break;
    for (const [id, r] of pending) { depth[id] = layer; parents[id] = r.id; }
  }
  return { depth, parents };
}
export function audit(state) {
  const errors = [], warnings = [];
  const ids = validateTerms(state.terms), active = new Set(state.config.active);
  if (active.size !== state.config.active.length) errors.push('Duplicate active IDs.');
  if (!state.config.seeds.length) errors.push('No starting terms configured.');
  for (const id of active) if (!ids.has(id)) errors.push(`Unknown active term: ${id}`);
  for (const id of state.config.seeds) if (!active.has(id)) errors.push(`Seed outside active vocabulary: ${id}`);
  const pairs = new Map();
  for (const r of Object.values(state.recipes)) {
    if (!['approved', 'rejected', 'unreviewed'].includes(r.status)) errors.push(`Invalid status: ${r.id}`);
    try { validateRecipe(r, ids); } catch (e) { errors.push(`${r.id}: ${e.message}`); }
    if (r.id !== recipeId(r)) errors.push(`Recipe ID mismatch: ${r.id}`);
  }
  const recipes = activeRecipes(state);
  for (const r of recipes) {
    const key = pairKey(r.a, r.b);
    if (pairs.has(key)) errors.push(`Conflicting approved pair: ${r.a} + ${r.b}`);
    pairs.set(key, r.result);
  }
  const { depth, parents } = closure(state.config.seeds, recipes);
  const unreachable = [...active].filter(id => depth[id] === undefined);
  if (unreachable.length) errors.push(`${unreachable.length} active terms unreachable from seeds.`);
  if (!recipes.length) errors.push('No approved recipes in active vocabulary.');
  const uses = Object.fromEntries([...active].map(id => [id, 0]));
  for (const r of recipes) for (const id of new Set([r.a, r.b])) uses[id]++;
  const terminals = [...active].filter(id => uses[id] === 0);
  for (const id of terminals) if (state.config.seeds.includes(id)) warnings.push(`Seed has no successful uses: ${id}`);
  const terminalShare = active.size ? terminals.length / active.size : 0;
  if (terminalShare > 0.6) warnings.push('More than 60% of active terms are terminal; inspect discovery pacing.');
  const byLayer = {};
  for (const n of Object.values(depth)) byLayer[n] = (byLayer[n] ?? 0) + 1;
  return { errors, warnings, active: active.size, approved: recipes.length, unreachable, terminals,
    byLayer, mostUsed: Object.entries(uses).sort((a, b) => b[1] - a[1]).slice(0, 15), depth, parents };
}
// Lua quoted strings use decimal byte escapes for controls (JSON's \uXXXX is not Lua).
export function luaString(value) {
  return '"' + String(value).replace(/[\\"\x00-\x1f\x7f]/g, c =>
    c === '\\' ? '\\\\' : c === '"' ? '\\"' : '\\' + c.charCodeAt(0).toString().padStart(3, '0')) + '"';
}
export function toLua(v) {
  if (v === null || v === undefined) return 'nil';
  if (typeof v === 'string') return luaString(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x]) : Object.entries(v);
  return '{' + entries.map(([k, x]) => `[${typeof k === 'number' ? k : luaString(k)}]=${toLua(x)}`).join(',') + '}';
}
export function compile(state) {
  const report = audit(state);
  if (report.errors.length) throw Error(`Build blocked:\n${report.errors.join('\n')}`);
  const index = new Map(state.config.active.map((id, i) => [id, i]));
  const byId = new Map(state.terms.map(t => [t.id, t]));
  const terms = state.config.active.map(id => {
    const t = byId.get(id);
    return { id, en: t.en ?? id, ja: t.ja, zhCN: t.zhCN, zhTW: t.zhTW,
      labels: t.labels ?? t.tags ?? [], notes: t.notes, terminal: report.terminals.includes(id) };
  });
  const rows = {}, incoming = {}, uses = {};
  for (const r of activeRecipes(state).sort((a, b) => a.id.localeCompare(b.id))) {
    let a = index.get(r.a), b = index.get(r.b), out = index.get(r.result);
    if (a > b) [a, b] = [b, a];
    (rows[a] ??= {})[b] = out;
    (incoming[out] ??= []).push([a, b]);
    for (const input of new Set([a, b])) (uses[input] ??= []).push([a, b, out]);
  }
  const hints = {};
  for (const [id, parent] of Object.entries(report.parents)) {
    const r = state.recipes[parent]; hints[index.get(id)] = [index.get(r.a), index.get(r.b)];
  }
  // Explicit numeric keys: Lua runtime term indices are 0-based; recipe lists are 1-based.
  const numericTable = object => '{' + Object.entries(object).map(([k, v]) => `[${k}]=${v}`).join(',') + '}';
  const list = xs => '{' + xs.map(x => '{' + x.join(',') + '}').join(',') + '}';
  const rowLua = numericTable(Object.fromEntries(Object.entries(rows).map(([a, row]) =>
    [a, numericTable(Object.fromEntries(Object.entries(row).map(([b, out]) => [b, String(out)])))])));
  const files = {
    'terms.lua': 'return ' + toLua(terms) + '\n',
    'recipes.lua': `-- Generated sparse approved recipes. Missing pair means failure; 0 is a valid result.\nlocal rows = ${rowLua}\nlocal M = {}\nfunction M.combine(a,b)\n  if a > b then a,b = b,a end\n  local row = rows[a]\n  return row and row[b] or nil\nend\nM.incoming = ${numericTable(Object.fromEntries(Object.entries(incoming).map(([k, v]) => [k, list(v)])))}\nM.uses = ${numericTable(Object.fromEntries(Object.entries(uses).map(([k, v]) => [k, list(v)])))}\nM.seeds = {${state.config.seeds.map(id => index.get(id)).join(',')}}\nfunction M.isTerminal(index) return M.uses[index] == nil end\n-- Returns a missing ingredient recipe nearest to the player's current collection.\n-- known is a set keyed by numeric term index; returns nil if no route exists.\nfunction M.hint(target, known)\n  if known[target] then return nil end\n  local depth, parent = {}, {}\n  for id, yes in pairs(known) do if yes then depth[id] = 0 end end\n  for layer = 1, ${terms.length} do\n    local pending, changed = {}, false\n    for result, candidates in pairs(M.incoming) do\n      if depth[result] == nil then\n        for _, pair in ipairs(candidates) do\n          if depth[pair[1]] ~= nil and depth[pair[2]] ~= nil then\n            pending[result] = pair; break\n          end\n        end\n      end\n    end\n    for result, pair in pairs(pending) do\n      depth[result], parent[result], changed = layer, pair, true\n    end\n    if depth[target] ~= nil then break end\n    if not changed then return nil end\n  end\n  local current = target\n  while parent[current] do\n    local pair = parent[current]\n    if known[pair[1]] and known[pair[2]] then return {pair[1], pair[2], current} end\n    if not known[pair[1]] then current = pair[1] else current = pair[2] end\n  end\n  return nil\nend\nreturn M\n`,
    'hints.lua': 'return ' + numericTable(Object.fromEntries(Object.entries(hints).map(([k, v]) => [k, '{' + v.join(',') + '}']))) + '\n',
    'manifest.json': JSON.stringify({ format: 1, terms: state.config.active, seeds: state.config.seeds,
      recipes: activeRecipes(state).map(r => ({ id: r.id, a: r.a, b: r.b, result: r.result })) }, null, 2) + '\n',
    'audit.json': JSON.stringify(report, null, 2) + '\n',
  };
  return files;
}
