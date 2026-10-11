import fs from 'node:fs/promises';
import OpenAI from "openai";

const openai = new OpenAI();

const words = JSON.parse(await fs.readFile('assets/words.json'));
const filtered_words = JSON.parse(await fs.readFile('./assets/filtered_words.json'));
const index_of_term = JSON.parse(await fs.readFile('./assets/term_index_map.json'));

const BATCH_SIZE = 3;
const embeddings = {
  indices: [],
  embeddings: []
};

const batch = filtered_words.slice(0, 0 + BATCH_SIZE);

const indices = batch.map(term => {
  const index = index_of_term[term['id']];

  if (index === undefined || words[index] === undefined) {
    throw new Error(`Missing word entry: ${term}`);
  }

  return index;
});

console.log(indices);

const inputs = indices.map(index =>
  JSON.stringify(words[index], null, 2)
);

console.log(inputs)

const response = await openai.embeddings.create({
  model: "text-embedding-3-small",
  input: inputs,
  encoding_format: "float"
});

console.log(response);

// for (const item of response.data) {
//   embeddings.indices.push(index_of_term[item.index]);
//   embeddings.embeddings.push(item.embedding);
// }

// console.log(
//   `Generated ${Math.min(i + BATCH_SIZE, filtered_words.length)}/${filtered_words.length} embeddings`
// );

// await fs.writeFile(
//   "./assets/embeddings.json",
//   JSON.stringify(embeddings, null, 2),
//   "utf8"
// );

// console.log("Embeddings generated at assets/embeddings.json.");
