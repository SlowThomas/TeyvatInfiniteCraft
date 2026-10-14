import fs from 'node:fs/promises';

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

let acc = 0;

for (const i of filtered_word_indices) {
  for (const j of filtered_word_indices) {
    if(j < i)
      continue;
    if(combination_result_of[i][j] !== -1)
      continue;

    const result_index = getResultIndex(i, j);
    if(result_index == -1){
      console.warn(`Cannot find appropriate result for pair ${data[i].id}, ${data[j].id}`)
      continue;
    }

    combination_result_of[i][j] = result_index;
    combination_result_of[j][i] = result_index;

    undefined_pair_count--;
    acc++;

    if(acc >= 1000){
      console.log(`${undefined_pair_count} undefined combinations remaining.`);
      acc = 0;
    }
  }
}
await atomicWriteJSON('assets/combination_map.json', combination_result_of);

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

function getResultIndex(a, b) {
  let max_score = 0;
  let best_result = -1;

  for (const index of filtered_word_indices) {
    const score = similarity[a][index] + similarity[b][index];
    if(score > max_score){
      max_score = score;
      best_result = index;
    }
  }

  return best_result;
}
