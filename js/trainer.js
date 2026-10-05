import fs from 'node:fs/promises'
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
const labeled_terms = JSON.parse(await fs.readFile('assets/labeled_terms.json', 'utf8'));
const label_depth = {
  "element": 1,
  "gemstone": 2,
  "object": 3,
  "specialty": 4,
  "food": 5,
  "enemy": 6,
  "living-being": 7,
  "drop": 8,
  "item": 9,
  "talent-material": 10,
  "weapon-material": 11,
  "enemy-boss": 12,
  "drop-boss": 13,
  "weapon": 14,
  "facility": 15,
};
const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical'];
const base_rules = JSON.parse(await fs.readFile('assets/base_rules.json', 'utf8'));

function pairKey(a, b){
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function closure(starting_nodes, rules){
    const closure_set = new Set(starting_nodes);
    const node_stack = [...starting_nodes];
    while(node_stack.length){
        const node1 = node_stack.pop();
        for(const node2 of closure_set){
            for(const rule of rules){
                const result = rule['result'];
                const a = rule['a'];
                const b = rule['b'];
                if(!closure_set.has(result) && (
                    a === node1 && b === node2
                    || a === node2 && b === node1
                )){
                    closure_set.add(result);
                    node_stack.push(result);
                }
            }
        }
    }
    return closure_set;
}

const reachable = closure(seeds, base_rules);
const remaining = new Set();

for (let i = 0; i < labeled_terms['labels'].length; i++){
    const label = labeled_terms['labels'][i];
    const list = labeled_terms['term_lists'][i];
    console.log(`Label ${label} has ${list.length} terms.`);
    for (const term of list){
        if (!reachable.has(term)){
            remaining.add(term);
        }
    }
}

console.log(`Discovered ${reachable.size} reachable terms and ${remaining.size} remaining terms out of the ${data.length} terms.`);

// for (const id of reachable)
//     remaining.delete(id);

// while (remaining.size > 0) {
//     const candidates = [];

//     for (const targetId of remaining) {
//         const target = nodesById.get(targetId);

//         const proposal =
//             findBestIngredientCandidates(target, reachable);

//         candidates.push({
//             target,
//             proposal,
//             score: proposal.score
//         });
//     }

//     // easiest-to-express concepts first
//     candidates.sort((a, b) => b.score - a.score);

//     const batch = candidates.slice(0, BATCH_SIZE);

//     const generated = await generateRecipes(batch);

//     for (const rule of generated) {
//         if (!valid(rule))
//             continue;

//         addRule(rule);
//         reachable.add(rule.output);
//         remaining.delete(rule.output);
//     }
// }
