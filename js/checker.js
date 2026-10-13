import fs from 'node:fs/promises';
const words = JSON.parse(await fs.readFile('assets/words.json', 'utf8'))
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));
const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));
const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical', 'slime', 'hilichurl'];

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
                // console.log(data[result]['id']);
            }
        }
    }
    return closure_set;
}

const reachable = closure(seeds);

let acc = 0;
for(let i = 0; i < combination_result_of.length; i++){
  for(let j = 0; j < combination_result_of[i].length; j++){
    if(combination_result_of[i][j] !== -1 && (!reachable.has(combination_result_of[i][j]))){
      console.log(words[combination_result_of[i][j]]);
    }
    if(combination_result_of[i][j] === -1)
      acc++;
  }
}
console.log(acc);
