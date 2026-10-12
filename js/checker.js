import fs from 'node:fs/promises';
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));
const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));

{
  const target = index_of_term['activated'];
  const a = index_of_term['catalyze'];
  const b = index_of_term['catalyze'];
  console.log(combination_result_of[a][b] == target);
}
{
  const target = index_of_term['aggravate'];
  const a = index_of_term['catalyze'];
  const b = index_of_term['electro'];
  console.log(combination_result_of[a][b] == target);
  console.log(combination_result_of[b][a] == target);
}
{
  const target = index_of_term['burgeon'];
  const a = index_of_term['bloom'];
  const b = index_of_term['pyro'];
  console.log(combination_result_of[a][b] == target);
  console.log(combination_result_of[b][a] == target);
}
{
  const target = index_of_term['dendro-core'];
  const a = index_of_term['dendro'];
  const b = index_of_term['bloom'];
  console.log(combination_result_of[a][b] == target);
  console.log(combination_result_of[b][a] == target);
}
