import fs from 'node:fs/promises'
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));

function pairKey(a, b){
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}


const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical'];

const reachable_set = new Set(seeds);
const unused = new Set(data.map(x => x.id));

const rule_template = {
  "a": "",
  "b": "",
  "result": "",
  "depth": 1,
  "locked": true
}

// Fixed rules
const base_rule = JSON.parse(await fs.readFile('assets/base_rules.json', 'utf8'));


for (const s of seeds)
  unused.delete(s);

