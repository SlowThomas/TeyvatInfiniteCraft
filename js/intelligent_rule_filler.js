import fs from 'node:fs/promises';
import OpenAI from 'openai';
import FastPriorityQueue from 'fastpriorityqueue';

const openai = new OpenAI();
const data = JSON.parse(await fs.readFile('assets/words.json', 'utf8'));
const filtered_words = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const set_of_filtered_term_ids = new Set(filtered_words.map(item => item.id));
const labeled_terms = JSON.parse(await fs.readFile('assets/labeled_terms.json', 'utf8'));
const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));
const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));
const embeddings = JSON.parse(await fs.readFile('assets/embeddings.json', 'utf8'));
const term_index_to_embedding = new Map(embeddings.indices.map((index, i) => [index, embeddings.embeddings[i]]));

normalizeCombinationMap();
await atomicWriteJSON('assets/combination_map.json', combination_result_of);

for (const list of labeled_terms.term_lists) {
  for (const term of list) {
    const index = index_of_term[term];

    if (index === undefined) {
      throw new Error(`Missing index for term: ${term}`);
    }

    if (!term_index_to_embedding.has(index)) {
      throw new Error(`Missing embedding for term: ${term}`);
    }
  }
}

let undefined_pair_count = 0;
for (let i = 0; i < combination_result_of.length; i++){
  if(!set_of_filtered_term_ids.has(data[i].id))
    continue;
  for (let j = i; j < combination_result_of[i].length; j++){
    if(combination_result_of[i][j] !== -1)
      continue;
    if(!set_of_filtered_term_ids.has(data[j].id))
      continue;
    undefined_pair_count++;
  }
}
console.log(`${undefined_pair_count} undefined combinations remaining.`);

const REQUEST_BATCH_SIZE = 32;

let batch = [];

for (let i = 0; i < combination_result_of.length; i++){
  if(!set_of_filtered_term_ids.has(data[i].id))
    continue;
  for (let j = i; j < combination_result_of[i].length; j++){
    if(combination_result_of[i][j] !== -1)
      continue;
    if(!set_of_filtered_term_ids.has(data[j].id))
      continue;

    const candidates_with_info = outputCandidates(i, j).map(candidate_index => data[candidate_index]);
    const quest = {
      a: data[i],
      b: data[j],
      candidates: candidates_with_info,
    }

    batch.push(quest);

    if(batch.length >= REQUEST_BATCH_SIZE){
      try{
        await trainBatch(batch);
        undefined_pair_count -= batch.length;
        console.log(`Batch trained; ${undefined_pair_count} undefined combinations remaining.`);
      } catch (error) {
        console.warn(`Batch failed: ${error}`);
        console.warn(`Skipping batch.`);
      }
      batch = [];
    }
  }
}
if(batch.length){
  try{
    await trainBatch(batch);
    undefined_pair_count -= batch.length;
    console.log(`Batch trained; ${undefined_pair_count} undefined combinations remaining.`);
  } catch (error) {
    console.warn(`Batch failed: ${error}`);
    console.warn(`Skipping batch.`);
  }
}

console.log();
console.log("=== Training Finished ===");

// ----------------------------------------- functions -----------------------------------------

function dot_prod(a, b){
  let result = 0;
  for(let i = 0; i < a.length; i++){
    result += a[i] * b[i];
  }
  return result;
}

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

function normalizeCombinationMap() {
  for (let i = 0; i < combination_result_of.length; i++) {
    for (let j = i; j < combination_result_of.length; j++) {
      const ab = combination_result_of[i][j];
      const ba = combination_result_of[j][i];

      if (
        ab !== -1 &&
        ba !== -1 &&
        ab !== ba
      ) {
        throw new Error(
          `Inconsistent mapping for ${data[i].id} + ${data[j].id}`
        );
      }

      const result = ab !== -1 ? ab : ba;

      combination_result_of[i][j] = result;
      combination_result_of[j][i] = result;
    }
  }
}

function pairKey(a, b){
  return JSON.stringify(a < b ? [a,b] : [b,a]);
}

function combinedEmbedding(a, b) {
  const ea = term_index_to_embedding.get(a);
  const eb = term_index_to_embedding.get(b);

  const result = new Array(ea.length);

  let norm = 0;

  for (let i = 0; i < ea.length; i++) {
    result[i] = ea[i] + eb[i];
    norm += result[i] * result[i];
  }

  norm = Math.sqrt(norm);

  for (let i = 0; i < result.length; i++) {
    result[i] /= norm;
  }

  return result;
}

function outputCandidates(a, b, count = 32) {
  const candidates = [];

  const querya = term_index_to_embedding.get(a);
  const pqa = new FastPriorityQueue(
    (x, y) =>
      dot_prod(term_index_to_embedding.get(x), querya) <
      dot_prod(term_index_to_embedding.get(y), querya)
  );
  for (const index of term_index_to_embedding.keys()) {
    pqa.add(index);
    if (pqa.size > count / 4)
      pqa.poll();
  }

  const queryb = term_index_to_embedding.get(b);
  const pqb = new FastPriorityQueue(
    (x, y) =>
      dot_prod(term_index_to_embedding.get(x), queryb) <
      dot_prod(term_index_to_embedding.get(y), queryb)
  );
  for (const index of term_index_to_embedding.keys()) {
    if(pqa.has(index)) continue;
    pqb.add(index);
    if (pqb.size > count / 4)
      pqb.poll();
  }

  const queryab = combinedEmbedding(a, b);
  const pqab = new FastPriorityQueue(
    (x, y) =>
      dot_prod(term_index_to_embedding.get(x), queryab) <
      dot_prod(term_index_to_embedding.get(y), queryab)
  );
  for (const index of term_index_to_embedding.keys()) {
    if(pqa.has(index)) continue;
    if(pqb.has(index)) continue;
    pqab.add(index);
    if (pqab.size > count / 2)
      pqab.poll();
  }

  while (!pqab.isEmpty() || !pba.isEmpty() || !pqb.isEmpty()){
    if(!pqb.isEmpty())
      candidates.push(pqb.poll());
    if(!pqa.isEmpty())
      candidates.push(pqa.poll());
    if(!pqab.isEmpty())
      candidates.push(pqab.poll());
  }

  candidates.reverse();
  return candidates;
}

const RELATIONS = new Set([
  'composition',
  'transformation',
  'subtype',
  'genshin-lore',
  'association',
  'wordplay'
]);

function validateBatch(result, batch) {
  const errors = [];

  if (!Array.isArray(result)) {
    return ['Response is not an array'];
  }

  if (result.length !== batch.length) {
    errors.push(
      `Expected ${batch.length} recipes, got ${result.length}`
    );
  }

  const pairs = new Map(
    batch.map(q => [pairKey(q.a.id, q.b.id), q])
  );

  const returned_pairs = new Set();

  for (const recipe of result) {
    const {
      a,
      b,
      result,
      relation,
      confidence
    } = recipe;

    const ab = pairKey(a, b);

    if (!pairs.has(ab)) {
      errors.push(`Unknown pair: ${ab}`);
      continue;
    }

    if (returned_pairs.has(ab)) {
      errors.push(`Duplicate pair: ${ab}`);
    }

    returned_pairs.add(ab);

    const quest = pairs.get(ab);

    const allowed_results = new Set(
      quest.candidates.map(term_with_info => term_with_info.id)
    );

    if (!allowed_results.has(result)) {
      errors.push(
        `${ab}: invalid combination result ${result}`
      );
    }

    if (!RELATIONS.has(relation)) {
      errors.push(
        `${ab}: invalid relation "${relation}"`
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

  for (const pair of pairs.keys()) {
    if (!returned_pairs.has(pair)) {
      errors.push(`Missing pair: ${pair}`);
    }
  }

  return errors;
}

const recipe_schema = {
  type: 'object',
  properties: {
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          a: {
            type: 'string'
          },
          b: {
            type: 'string'
          },
          result: {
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
          'a',
          'b',
          'result',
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

async function trainBatch(batch, max_attempts=10){
  const MAX_ATTEMPTS = max_attempts;

  let feedback = '';
  let accepted = null;
  let last_errors = [];
  let last_error = null;
  
  for(let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++){
      const prompt = `
Input:
\`\`\`json
${JSON.stringify(batch, null, 2)}
\`\`\`

You are completing the recipe table for a Genshin Impact Infinite Craft game.

For every supplied unordered input pair, select exactly one output.

A + B = B + A.

Each input object contains a list of candidate outputs. You must select the
best result's id from that pair's candidate list.

Prioritize:

1. literal combination or transformation
2. canonical Genshin relationship
3. subtype/category relationship
4. physical or functional relationship
5. strong thematic association
6. wordplay, only if better semantic relationships do not exist

Prefer results that make a player think:
"That makes sense."

Do not force output diversity. Multiple recipes may have the same output.

Do not invent outputs.
Do not change the supplied inputs.
Every supplied pair must receive exactly one result.

${feedback}
`;

      const batch_recipe_schema = structuredClone(recipe_schema);

      batch_recipe_schema.properties.recipes.minItems =
        batch.length;

      batch_recipe_schema.properties.recipes.maxItems =
        batch.length;

      try{
        const response = await openai.responses.create({
          model: 'gpt-6-luna',
          input: prompt,

          text: {
            format: {
              type: 'json_schema',
              name: 'crafting_recipes',
              strict: true,
              schema: batch_recipe_schema
            }
          }
        });

        if(!response.output_text) {
          throw new Error('Response contained no output text.');
        }

        const parsed = JSON.parse(response.output_text);
        const recipes = parsed.recipes;

        const errors = validateBatch(recipes, batch);
        if (errors.length != 0){

          last_errors = errors;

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

        accepted = {
          recipes,
          // responseText: response.output_text
        };

        break;

    } catch (error) {
      last_error = error;
    
      console.error(
        `Request failed, attempt ${attempt}/${MAX_ATTEMPTS}:`,
        error
      );
    }
  }

  if(accepted === null) {
    await fs.appendFile(
      'assets/error_batches_on_filler.jsonl',
      JSON.stringify({
        timestamp: new Date().toISOString(),
        label,
        batch: batch,
        errors: last_errors,
        exception: last_error?.message ?? null
      }) + '\n',
      'utf8'
    );
    throw new Error(
      `Batch failed after ${MAX_ATTEMPTS} attempts`
    );
  }

  const next_map =
    combination_result_of.map(row => row.slice());

  const updates = [];

  for(const recipe of accepted.recipes){
    const index_a = index_of_term[recipe.a];
    const index_b = index_of_term[recipe.b];
    const index_result = index_of_term[recipe.result];

    next_map[index_a][index_b] = index_result;
    next_map[index_b][index_a] = index_result;

    updates.push({
      recipe,
      index_a,
      index_b,
      index_result
    });
  }

  await atomicWriteJSON(
    'assets/combination_map.json',
    next_map
  );
  
  for (const {
    recipe,
    index_a,
    index_b,
    index_result
  } of updates) {
    combination_result_of[index_a][index_b] = index_result;
    combination_result_of[index_b][index_a] = index_result;
  }

  try{
    await fs.appendFile(
      'assets/training_responses.jsonl',
      JSON.stringify({
        timestamp: new Date().toISOString(),
        label,
        recipes: accepted.recipes
      }) + '\n',
      'utf8'
    );
  } catch (error) {
    console.warn(
      'Recipe committed, but audit logging failed:',
      error
    );
  }
}
