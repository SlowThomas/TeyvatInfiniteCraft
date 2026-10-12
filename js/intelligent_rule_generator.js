import fs from 'node:fs/promises';
import OpenAI from 'openai';
import FastPriorityQueue from 'fastpriorityqueue';

const openai = new OpenAI();

const data = JSON.parse(await fs.readFile('assets/words.json', 'utf8'));
const filtered_words = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const labeled_terms = JSON.parse(await fs.readFile('assets/labeled_terms.json', 'utf8'));

const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical', 'slime', 'hilichurl'];

const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));

const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));

async function atomicWriteJSON(path, value) {
  const temp = `${path}.tmp`;

  const handle = await fs.open(temp, 'w');

  try {
    await handle.writeFile(
      JSON.stringify(value, null, 2),
      'utf8'
    );

    await handle.sync();
  } finally {
    await handle.close();
  }

  await fs.rename(temp, path);
}

function pairKey(a, b){
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function closure(starting_nodes){
    const closure_set = new Set(starting_nodes.map((term) => index_of_term[term]));
    const node_stack = starting_nodes.map((term) => index_of_term[term]);
    while(node_stack.length){
        const node1 = node_stack.pop();
        for(const node2 of closure_set){
            const result = combination_result_of[node1][node2];
            if(result != -1 && !closure_set.has(result)){
                closure_set.add(result);
                node_stack.push(result);
                console.log(data[result]['id']);
            }
        }
    }
    return closure_set;
}

let reachable = closure(seeds);
const initially_unreachable = new Set();
const used_pairs = new Set();
const input_counts = {};

for (let i = 0; i < labeled_terms['labels'].length; i++){
    const list = labeled_terms['term_lists'][i];
    for (const term of list){
        if (!reachable.has(index_of_term[term])){
            initially_unreachable.add(index_of_term[term]);
        }
    }
}

for (let i = 0; i < combination_result_of.length; i++){
  for (let j = 0; j < combination_result_of[i].length; j++){
    if(combination_result_of[i][j] === -1)
      continue;

    const a = data[i].id;
    const b = data[j].id;
    const key = pairKey(a, b);

    if(used_pairs.has(key))
      continue;

    used_pairs.add(key);

    input_counts[a] = (input_counts[a] ?? 0) + 1;

    if (a !== b)
      input_counts[b] = (input_counts[b] ?? 0) + 1;
  }
}

console.log(`Discovered ${reachable.size} reachable terms and ${initially_unreachable.size} unreachable terms out of the ${filtered_words.length} terms.`);
console.log();

const embeddings = JSON.parse(await fs.readFile('assets/embeddings.json', 'utf8'));
const term_index_to_embedding = new Map();
for(let i = 0; i < embeddings['indices'].length; i++){
  term_index_to_embedding.set(embeddings['indices'][i], embeddings['embeddings'][i]);
}

function dot_prod(a, b){
  let result = 0;
  for(let i = 0; i < a.length; i++){
    result += a[i] * b[i];
  }
  return result;
}

const RELATIONS = new Set([
  'composition',
  'transformation',
  'subtype',
  'genshin-lore',
  'association',
  'wordplay'
]);

function validateBatch(result, batch, usedPairs) {
  const errors = [];

  if (!Array.isArray(result)) {
    return ['Response is not an array'];
  }

  if (result.length !== batch.length) {
    errors.push(
      `Expected ${batch.length} recipes, got ${result.length}`
    );
  }

  const targets = new Map(
    batch.map(q => [q.target, q])
  );

  const returnedTargets = new Set();
  const batchPairs = new Set();

  for (const recipe of result) {
    const {
      target,
      a,
      b,
      relation,
      confidence
    } = recipe;

    if (!targets.has(target)) {
      errors.push(`Unknown target: ${target}`);
      continue;
    }

    if (returnedTargets.has(target)) {
      errors.push(`Duplicate target: ${target}`);
    }

    returnedTargets.add(target);

    const question = targets.get(target);

    const allowedPairs = new Set(
      question.pairs.map(([x, y]) => pairKey(x, y))
    );

    const key = pairKey(a, b);

    if (!allowedPairs.has(key)) {
      errors.push(
        `${target}: invalid pair [${a}, ${b}]`
      );
    }

    if (usedPairs.has(key)) { // TODO: maintain a usedPairs list
      errors.push(
        `${target}: pair [${a}, ${b}] was already used`
      );
    }

    if (batchPairs.has(key)) {
      errors.push(
        `${target}: pair [${a}, ${b}] duplicated inside batch`
      );
    }

    batchPairs.add(key);

    if (!RELATIONS.has(relation)) {
      errors.push(
        `${target}: invalid relation "${relation}"`
      );
    }

    if (
      typeof confidence !== 'number' ||
      confidence < 0 ||
      confidence > 1
    ) {
      errors.push(
        `${target}: invalid confidence`
      );
    }
  }

  for (const target of targets.keys()) {
    if (!returnedTargets.has(target)) {
      errors.push(`Missing target: ${target}`);
    }
  }

  return errors;
}

const label_description = {
  "element": "Prefer elemental substances, reactions, forces, or concepts.",
  "gemstone": "Prefer element + mineral/gem/material relationships.",
  "object": "Prefer physical composition, function, or recognizable object relationships.",
  "specialty": "Prefer region + plant/object/material or ecological relationships.",
  "food": "Prefer ingredient + ingredient, ingredient + cooking method, or known dish associations.",
  "enemy": "Prefer creature + element, creature + faction, environment + creature, etc.",
  "living-being": "Prefer species, habitat, biological, elemental, or lore relationships.",
  "drop": "Prefer source enemy + body/material/component relationships.",
  "item": "Broad category; prefer the item's actual function or origin rather than generic associations.",
  "talent-material": "Prefer region/domain + concept/material relationships.",
  "weapon-material": "Prefer mineral/material + processing/region relationships.",
  "enemy-boss": "Prefer base creature/faction + element/title/location.",
  "drop-boss": "Strongly prefer boss/source + material/theme.",
  "weapon": "Prefer weapon type + material/element/character/faction/theme.",
  "facility": "Prefer location + function, institution + purpose, or region + structure."
}

const recipeSchema = {
  type: 'object',
  properties: {
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          target: {
            type: 'string'
          },
          a: {
            type: 'string'
          },
          b: {
            type: 'string'
          },
          relation: {
            type: 'string',
            enum: [
              'composition',
              'transformation',
              'subtype',
              'genshin-lore',
              'association',
              'wordplay'
            ]
          },
          confidence: {
            type: 'number',
            minimum: 0,
            maximum: 1
          }
        },
        required: [
          'target',
          'a',
          'b',
          'relation',
          'confidence'
        ],
        additionalProperties: false
      }
    }
  },
  required: ['recipes'],
  additionalProperties: false
};

// TODO: rewrite according to https://chatgpt.com/g/g-p-6ac2a038aba48191bfa4de415cc69493-teyvat-infinite-craft/c/6acc3274-eaec-83e8-82cb-e3e0bb9c0ac5
async function trainMappingOnBatch(label, training_batch, training_batch_input_counts){
  const MAX_ATTEMPTS = 4;

  let feedback = '';

  
  for(let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++){
      const prompt = `
Rule: You are constructing crafting recipes for a Genshin Impact–themed Infinite Craft game.

Each recipe has the form:

{input_a, input_b} -> target

The two inputs are unordered, so:

A + B = B + A

Your task is to choose exactly one input pair for each supplied TARGET.

LABEL BEING GENERATED:
${label}

LABEL DESCRIPTION:
${label_description[label]}

TRAINING BATCH:
${JSON.stringify(training_batch, null, 2)}

INPUT USAGE COUNTS:
${JSON.stringify(training_batch_input_counts, null, 2)}

Rules:

1. Every input must come exactly from field "pairs" of each objects of TRAINING BATCH.
2. The output must be exactly the corresponding target term.
3. Inputs are unordered. Treat [A, B] and [B, A] as the same pair.
4. A self-pair [A, A] is allowed, but use it only when it is semantically natural.
5. Prefer recipes that a player could reasonably understand after discovering them.
6. Prefer direct semantic relationships over vague associations.
7. Prefer, in order:
   a. literal composition or transformation,
   b. canonical Genshin relationship,
   c. category or subtype relationship,
   d. strong thematic association,
   e. wordplay or indirect association.
8. Do not repeatedly use a small number of generic inputs when better alternatives exist.
9. Consider INPUT USAGE COUNTS. When two recipes are similarly good, prefer the pair whose ingredients have been used less often.
10. Do not choose an input merely because its name shares a word with the target unless the relationship also makes semantic sense.
11. Do not invent terminology outside the supplied vocabulary.
12. Each target must receive exactly one pair.
13. Different targets must not receive the same unordered input pair.
14. The recipe should make sense specifically for the supplied label.

Return JSON only, with this exact structure:

{
  "recipes": [
    {
      "target": "TARGET_ID",
      "a": "INPUT_ID",
      "b": "INPUT_ID",
      "relation": "composition | transformation | subtype | genshin-lore | association | wordplay",
      "confidence": 0.0
    }
  ]
}

The confidence value must be between 0 and 1.

Before selecting a pair, internally compare several plausible alternatives. Return only the final JSON, not your reasoning.
`;

    try{
      const response = await openai.responses.create({
        model: 'gpt-6-luna',
        input: prompt + feedback,

        text: {
          format: {
            type: 'json_schema',
            name: 'crafting_recipes',
            strict: true,
            schema: recipeSchema
          }
        }
      });

      if(!response.output_text) {
        throw new Error('Response contained no output text.');
      }

      const parsed = JSON.parse(response.output_text);
      const recipes = parsed.recipes;

      const errors = validateBatch(recipes, training_batch, used_pairs);
      if (errors.length != 0){

        feedback = `

The previous answer failed validation:

${errors.join('\n')}

Regenerate the entire batch and correct these errors.
`;
        console.error(
          `Validation failed, attempt ${attempt}/${MAX_ATTEMPTS}`
        );

        continue;
      }
    } catch (error) {
    
      console.error(
        `Request failed, attempt ${attempt}/${MAX_ATTEMPTS}:`,
        error
      );
      continue;
    }
    for(const recipe of recipes){
      used_pairs.add(pairKey(recipe.a, recipe.b));
      const index_a = index_of_term[recipe.a];
      const index_b = index_of_term[recipe.b];
      const index_result = index_of_term[recipe.target];

      combination_result_of[index_a][index_b] = index_result;
      combination_result_of[index_b][index_a] = index_result;
      input_counts[recipe.a]++;
      if(recipe.a !== recipe.b)
        input_counts[recipe.b]++;

    }
    await fs.appendFile(
      'assets/training_responses.jsonl',
      response.output_text + '\n',
      'utf8'
    );
    await atomicWriteJSON(
      'assets/combination_map.json',
      combination_result_of
    );
    return;
  }
  await fs.appendFile(
    'assets/error_batches.jsonl',
    JSON.stringify({
      timestamp: new Date().toISOString(),
      label,
      batch: training_batch,
      errors
    }) + '\n',
    'utf8'
  );
  throw new Error(
      `Batch failed after ${MAX_ATTEMPTS} attempts`
  );
}

const REQUEST_BATCH_SIZE = 20;
let max_candidate_count = 16;

for(let i = 0; i < labeled_terms['term_lists'].length; i++){
  const list = labeled_terms['term_lists'][i];
  const label = labeled_terms['labels'][i];
  let batch_input_counts = {};
  let training_batch = [];
  for(const term of list){
    const term_index = index_of_term[term];
    if(reachable.has(term_index))
      continue;
    const candidates = [];
    const pq = new FastPriorityQueue((a, b) => dot_prod(term_index_to_embedding.get(a), term_index_to_embedding.get(term_index)) < dot_prod(term_index_to_embedding.get(b), term_index_to_embedding.get(term_index)));
    for(const reachable_term_index of reachable){
      pq.add(reachable_term_index);
      if(pq.size > max_candidate_count)
        pq.poll();
    }
    while(!pq.isEmpty()){
      candidates.push(pq.poll());
    }

    const input_pairs = [];
    for(let i = candidates.length - 1; i >= 0; i--){
      for(let j = i; j >= 0; j--){
        if(!used_pairs.has(pairKey(data[candidates[i]]['id'], data[candidates[j]]['id'])))
          input_pairs.push([data[candidates[i]]['id'], data[candidates[j]]['id']]);
      }
    }
    if (input_pairs.length === 0) {
      console.log(`Warning: No available input pairs for target ${term}`);
      max_candidate_count *= 2;
      console.log(`Updated max_candidate_count to ${max_candidate_count}`);
      i--;
      break;
    }

    const quest = {
      "target": term,
      "pairs": input_pairs
    };

    for(const index of candidates){
      if(!(data[index]['id'] in input_counts))
        input_counts[data[index]['id']] = 0;
      batch_input_counts[data[index]['id']] = input_counts[data[index]['id']];
    }

    training_batch.push(quest);
    if(training_batch.length >= REQUEST_BATCH_SIZE){
      await trainMappingOnBatch(label, training_batch, batch_input_counts);
      reachable = closure(seeds);
      training_batch = [];
      batch_input_counts = {};
    }
  }
  if(training_batch.length != 0){
    await trainMappingOnBatch(label, training_batch, batch_input_counts);
    reachable = closure(seeds);
    training_batch = [];
    batch_input_counts = {};
  }
}
