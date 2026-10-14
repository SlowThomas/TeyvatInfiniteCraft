import fs from 'node:fs/promises'

const data = JSON.parse(await fs.readFile('assets/words.json', 'utf8'));
const filtered_words = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const labeled_terms = JSON.parse(await fs.readFile('assets/labeled_terms.json', 'utf8'));
const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));
const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical', 'slime', 'hilichurl'];

const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));

function addRule(a, b, result){
    combination_result_of[index_of_term[a]][index_of_term[b]] = index_of_term[result];
    combination_result_of[index_of_term[b]][index_of_term[a]] = index_of_term[result];
}

function removeRule(a, b){
    combination_result_of[index_of_term[a]][index_of_term[b]] = -1;
    combination_result_of[index_of_term[b]][index_of_term[a]] = -1;
}

// ------------------------------- Fixated semantics -------------------------------
// addRule('electro-slime', 'hilichurl', 'hilichurl');
// addRule('hilichurl', 'dendro', 'hilichurl');
// addRule('hilichurl', 'cryo', 'hilichurl');
// addRule('hilichurl', 'geo', 'hilichurl');
// addRule('guide-to-admonition', 'guide-to-admonition', 'guide-to-admonition');
// addRule('guide-to-resistance', 'guide-to-resistance', 'guide-to-resistance');
// addRule('guide-to-prosperity', 'guide-to-prosperity', 'guide-to-prosperity');
// addRule('guide-to-transience', 'guide-to-transience', 'guide-to-transience');
// addRule('guide-to-contention', 'guide-to-contention', 'guide-to-contention');

removeRule('electro-slime', 'hilichurl');
removeRule('hilichurl', 'dendro');
removeRule('hilichurl', 'cryo');
removeRule('hilichurl', 'geo');
removeRule('guide-to-admonition', 'guide-to-admonition');
removeRule('guide-to-resistance', 'guide-to-resistance');
removeRule('guide-to-prosperity', 'guide-to-prosperity');
removeRule('guide-to-transience', 'guide-to-transience');
removeRule('guide-to-contention', 'guide-to-contention');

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

const reachable = closure(seeds);
const remaining = new Set();

for (let i = 0; i < labeled_terms['labels'].length; i++){
    const list = labeled_terms['term_lists'][i];
    for (const term of list){
        if (!reachable.has(index_of_term[term])){
            remaining.add(index_of_term[term]);
        }
    }
}

// Export Fixed semantics

console.log(`Discovered ${reachable.size} reachable terms and ${remaining.size} unreachable terms out of the ${filtered_words.length} terms.`);
console.log();

console.log("Overwriting files:");

console.log("  combination_map.json");
await fs.writeFile(
  'assets/combination_map.json',
  JSON.stringify(combination_result_of, null, 2),
  'utf8'
);
