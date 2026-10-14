import fs from 'node:fs/promises';
import OpenAI from 'openai';
import FastPriorityQueue from 'fastpriorityqueue';

const openai = new OpenAI();

const CONCURRENCY = 16;
const REQUEST_BATCH_SIZE = 32;

const RELATIONS = new Set([
  'composition',
  'transformation',
  'subtype',
  'genshin-lore',
  'association',
  'wordplay'
]);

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

const data = JSON.parse(await fs.readFile('assets/words.json', 'utf8'));
const filtered_words = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));
const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));
const embeddings = JSON.parse(await fs.readFile('assets/embeddings.json', 'utf8'));
const term_index_to_embedding = new Map(embeddings.indices.map((index, i) => [index, embeddings.embeddings[i]]));

const filtered_word_indices = filtered_words.map(term_info => {
  const index = index_of_term[term_info.id];

  if (index === undefined)
    throw new Error(`Missing index for term: ${term_info.id}`);

  if (!term_index_to_embedding.has(index))
    throw new Error(`Missing embedding for term: ${term_info.id}`);

  return index;
});

const similarity = Array.from(
  { length: combination_result_of.length },
  () => new Float32Array(combination_result_of.length)
);

for (const i of filtered_word_indices) {
  for (const j of filtered_word_indices) {
    if(j < i)
      continue;

    const score = dot_prod(
      term_index_to_embedding.get(i),
      term_index_to_embedding.get(j)
    );

    similarity[i][j] = score;
    similarity[j][i] = score;
  }
}

const nearest_to_term = new Map();

for (const i of filtered_word_indices) {
  const pq = new FastPriorityQueue(
    (x, y) => similarity[i][x] < similarity[i][y]
  );

  // Keep more than 8 because some may get excluded later.
  for (const x of filtered_word_indices) {
    pq.add(x);

    if (pq.size > 32)
      pq.poll();
  }

  const nearest = [];

  while (!pq.isEmpty())
    nearest.push(pq.poll());

  nearest.reverse();

  nearest_to_term.set(i, nearest);
}

normalizeCombinationMap();
await atomicWriteJSON('assets/combination_map.json', combination_result_of);

let undefined_pair_count = 0;
for (const i of filtered_word_indices) {
  for (const j of filtered_word_indices){
    if(j < i)
      continue;
    if(combination_result_of[i][j] === -1)
      undefined_pair_count++;
  }
}
console.log(`${undefined_pair_count} undefined combinations remaining.`);

let batch_tasks = [];
let batch_terms = Object.create(null);;

let wave = [];

for (const i of filtered_word_indices) {
  for (const j of filtered_word_indices) {
    if(j < i)
      continue;
    if(combination_result_of[i][j] !== -1)
      continue;

    const quest = {
      a: data[i].id,
      b: data[j].id,
      candidates: outputCandidates(i, j).map(candidate_index => data[candidate_index].id),
    }

    batch_tasks.push(quest);

    if(!(quest.a in batch_terms))
        batch_terms[quest.a] = {
          labels: data[i].tags,
          notes: data[i].notes ?? "None"
        }
    if(!(quest.b in batch_terms))
        batch_terms[quest.b] = {
          labels: data[j].tags,
          notes: data[j].notes ?? "None"
        }
    for(const candidate of quest.candidates)
      if(!(candidate in batch_terms))
        batch_terms[candidate] = {
          labels: data[index_of_term[candidate]].tags,
          notes: data[index_of_term[candidate]].notes ?? "None"
        }

    if(batch_tasks.length >= REQUEST_BATCH_SIZE){
      wave.push({
        terms: batch_terms,
        tasks: batch_tasks
      });

      batch_tasks = [];
      batch_terms = Object.create(null);;

      if(wave.length === CONCURRENCY) {
        try{
          const successful = await processWave(wave);
          for(const batch of successful)
            undefined_pair_count -= batch.length;
          console.log(`Wave trained; ${undefined_pair_count} undefined combinations remaining.`);
        } catch (error) {
          console.warn(`Wave failed: ${error}`);
          console.warn(`Skipping Wave.`);
        }
        wave = [];
      }
    }
  }
}
if(batch_tasks.length){
  wave.push({
    terms: batch_terms,
    tasks: batch_tasks
  });
}
if(wave.length){
  try{
    const successful = await processWave(wave);
    for(const batch of successful)
      undefined_pair_count -= batch.length;
    console.log(`Wave trained; ${undefined_pair_count} undefined combinations remaining.`);
  } catch (error) {
    console.warn(`Wave failed: ${error}`);
    console.warn(`Skipping Wave.`);
  }
}

console.log();
if (undefined_pair_count === 0) {
  console.log("=== Training Complete ===");
} else {
  console.log(
    `=== Pass Finished: ${undefined_pair_count} combinations remain undefined ===`
  );
}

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

function outputCandidates(a, b, count = 32) {
  const set = new Set();
  const candidates = [];

  const pqab = new FastPriorityQueue(
    (x, y) =>
      similarity[a][x] + similarity[b][x] <
      similarity[a][y] + similarity[b][y]
  );
  for (const index of filtered_word_indices) {
    pqab.add(index);
    if (pqab.size > count / 2)
      pqab.poll();
  }
  const list_ab = [];
  while (!pqab.isEmpty()) list_ab.push(pqab.poll());
  for(const item of list_ab) set.add(item);

  const list_a = nearest_to_term
  .get(a)
  .filter(x => !set.has(x))
  .slice(0, 8);
  for(const item of list_a) set.add(item);

  const list_b = nearest_to_term
  .get(b)
  .filter(x => !set.has(x))
  .slice(0, 8);

  while(list_ab.length)
    candidates.push(list_ab.pop());

  while (list_a.length || list_b.length){
    if(list_a.length)
      candidates.push(list_a.pop());
    if(list_b.length)
      candidates.push(list_b.pop());
  }

  return candidates;
}

function validateBatch(results, batch) {
  const errors = [];

  if (!Array.isArray(results)) {
    return ['Response is not an array'];
  }

  if (results.length !== batch.length) {
    errors.push(
      `Expected ${batch.length} recipes, got ${results.length}`
    );
  }

  const pairs = new Map(
    batch.map(q => [pairKey(q.a, q.b), q])
  );

  const returned_pairs = new Set();

  for (const recipe of results) {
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
      quest.candidates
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
        `${ab}: invalid confidence`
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

The input contains:

- "terms": semantic metadata for term IDs.
- "tasks": unordered input pairs and the allowed output IDs for each pair.

For each object in "tasks", return exactly one recipe.
The result MUST be one of that task's "candidates".
Use "terms" only as semantic context.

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
        batch.tasks.length;

      batch_recipe_schema.properties.recipes.maxItems =
        batch.tasks.length;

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

        const errors = validateBatch(recipes, batch.tasks);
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

  return accepted.recipes;
}

  // if(accepted === null) {
  //   await fs.appendFile(
  //     'assets/error_batches_on_filler.jsonl',
  //     JSON.stringify({
  //       timestamp: new Date().toISOString(),
  //       batch: batch,
  //       errors: last_errors,
  //       exception: last_error?.message ?? null
  //     }) + '\n',
  //     'utf8'
  //   );
  //   throw new Error(
  //     `Batch failed after ${MAX_ATTEMPTS} attempts`
  //   );
  // }

async function commitRecipes(recipe_batches) {

  const next_map =
    combination_result_of.map(row => row.slice());

  for(const recipes of recipe_batches){
    for(const recipe of recipes){
      const index_a = index_of_term[recipe.a];
      const index_b = index_of_term[recipe.b];
      const index_result = index_of_term[recipe.result];

      if (combination_result_of[index_a][index_b] !== -1) {
        throw new Error(
          `Attempted to overwrite existing recipe: ${recipe.a} + ${recipe.b}`
        );
      }

      next_map[index_a][index_b] = index_result;
      next_map[index_b][index_a] = index_result;
    }
  }

  await atomicWriteJSON(
    'assets/combination_map.json',
    next_map
  );
  
  for(const recipes of recipe_batches){
    for(const recipe of recipes){
      const index_a = index_of_term[recipe.a];
      const index_b = index_of_term[recipe.b];
      const index_result = index_of_term[recipe.result];

      combination_result_of[index_a][index_b] = index_result;
      combination_result_of[index_b][index_a] = index_result;
    }
    try{
      await fs.appendFile(
        'assets/training_responses_filler.jsonl',
        JSON.stringify({
          timestamp: new Date().toISOString(),
          recipes: recipes
        }) + '\n',
        'utf8'
      );

      const low_confidence = recipes.filter(
        recipe => recipe.confidence < 0.7
      );
      if (low_confidence.length) {
        await fs.appendFile(
          'assets/low_confidence_filler.jsonl',
          JSON.stringify({
            timestamp: new Date().toISOString(),
            recipes: low_confidence
          }) + '\n',
          'utf8'
        );
      }
    } catch (error) {
      console.warn(
        'Recipe committed, but audit logging failed:',
        error
      );
    }
  }
}

async function processWave(batches) {
  const results = await Promise.allSettled(
    batches.map(batch => trainBatch(batch))
  );

  const successful = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];

    if (result.status === 'fulfilled') {
      successful.push(result.value);
    } else {
      console.error(
        `Batch ${i} failed:`,
        result.reason
      );
    }
  }

  if (successful.length > 0) {
    await commitRecipes(successful);
  }

  return successful;
}
