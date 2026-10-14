import fs from 'node:fs/promises'

const data = JSON.parse(await fs.readFile('assets/words.json', 'utf8'));
const filtered_words = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));
const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));

const runtime_terms = filtered_words.map(term => term.id);
const runtime_lib = filtered_words.map(term => ({
  id: term.id,
  en: term.en,
  ja: term.ja,
  zhCN: term.zhCN,
  zhTW: term.zhTW,
  labels: term.tags,
  notes: term.notes
}));

const runtime_index_of = new Map(
  runtime_terms.map((term, i) => [term, i])
);

const global_to_runtime = new Map();

for (let runtime = 0; runtime < runtime_terms.length; runtime++) {
  const term = runtime_terms[runtime];
  const global = index_of_term[term];

  global_to_runtime.set(global, runtime);
}

const n = runtime_terms.length;
const pair_count = n * (n + 1) / 2;

const results = new Uint16Array(pair_count);

function pairIndex(a, b) {
  if (a > b)
    [a, b] = [b, a];

  return a * n - a * (a + 1) / 2 + b;
}

for (let a = 0; a < n; a++) {
  const global_a =
    index_of_term[runtime_terms[a]];

  for (let b = a; b < n; b++) {
    const global_b =
      index_of_term[runtime_terms[b]];

    const global_result =
      combination_result_of[global_a][global_b];

    if (global_result === -1) {
      throw new Error(
        `Undefined runtime recipe: ${runtime_terms[a]} + ${runtime_terms[b]}`
      );
    }

    const runtime_result =
      global_to_runtime.get(global_result);

    if (runtime_result === undefined) {
      throw new Error(
        `Recipe produces term outside runtime vocabulary: ` +
        `${runtime_terms[a]} + ${runtime_terms[b]}`
      );
    }

    results[pairIndex(a, b)] = runtime_result;
  }
}

const buffer = Buffer.alloc(pair_count * 2);

for (let i = 0; i < results.length; i++) {
  buffer.writeUInt16LE(results[i], i * 2);
}

await fs.writeFile(
  'dist/combinations.bin',
  buffer
);

console.log("Compressed combination mapping produced.");

function toLua(value, indent = 0) {
  const pad = '  '.repeat(indent);
  const nextPad = '  '.repeat(indent + 1);

  if (value === null || value === undefined)
    return 'nil';

  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);

  if (typeof value === 'string')
    return JSON.stringify(value);

  if (Array.isArray(value)) {
    if (value.length === 0)
      return '{}';

    // return `{\n${value
    //   .map(item => `${nextPad}${toLua(item, indent + 1)},`)
    //   .join('\n')}\n${pad}}`;
    return `{\n${value
    .map((item, i) => `  [${i}] = ${toLua(item, 1)},`)
    .join('\n')}\n}`;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value);

    if (entries.length === 0)
      return '{}';

    return `{\n${entries
      .map(([key, val]) => {
        const luaKey = /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)
          ? key
          : `[${JSON.stringify(key)}]`;

        return `${nextPad}${luaKey} = ${toLua(val, indent + 1)},`;
      })
      .join('\n')}\n${pad}}`;
  }

  throw new Error(`Unsupported value: ${typeof value}`);
}

await fs.writeFile(
  'dist/terms.lua',
  `return ${toLua(runtime_lib)}\n`,
  'utf8'
);

console.log("Term library created.");
