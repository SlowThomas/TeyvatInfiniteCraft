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

const index_of_term = {};

for(let i = 0; i < data.length; i++){
    index_of_term[data[i]['id']] = i;
}

const combination_result_of = Array.from({ length: data.length }, () => Array(data.length).fill(-1));

for(const rule of base_rules){
    const result = index_of_term[rule['result']];
    const a = index_of_term[rule['a']];
    const b = index_of_term[rule['b']];
    combination_result_of[a][b] = result;
    combination_result_of[b][a] = result;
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

const reachable = closure(seeds);
const remaining = new Set();

for (let i = 0; i < labeled_terms['labels'].length; i++){
    const list = labeled_terms['term_lists'][i];
    // const label = labeled_terms['labels'][i];
    // console.log(`Label ${label} has ${list.length} terms.`);
    for (const term of list){
        if (!reachable.has(index_of_term[term])){
            remaining.add(index_of_term[term]);
        }
    }
}

console.log(`Discovered ${reachable.size} reachable terms and ${remaining.size} remaining terms out of the ${data.length} terms.`);

function addRule(a, b, result){
    combination_result_of[index_of_term[a]][index_of_term[b]] = index_of_term[result];
    combination_result_of[index_of_term[b]][index_of_term[a]] = index_of_term[result];
}

// ------------------------------- Fixated semantics -------------------------------

// 原魔
// tag "enemy": "id": "[enemy name]" -> "[]-[element name]-[enemy name]"
addRule('pyro', 'slime', 'pyro-slime');
addRule('hydro', 'slime', 'hydro-slime');
addRule('anemo', 'slime', 'anemo-slime');
addRule('geo', 'slime', 'geo-slime');
addRule('cryo', 'slime', 'cryo-slime');
addRule('electro', 'slime', 'electro-slime');
addRule('dendro', 'slime', 'dendro-slime');

addRule('pyro', 'specter', 'pyro-specter');
addRule('hydro', 'specter', 'hydro-specter');
addRule('anemo', 'specter', 'anemo-specter');
addRule('geo', 'specter', 'geo-specter');
addRule('cryo', 'specter', 'cryo-specter');
addRule('electro', 'specter', 'electro-specter');
addRule('dendro', 'specter', 'dendro-specter');

addRule('physical', 'hilichurl', 'hilichurl-fighter');
addRule('pyro', 'hilichurl', 'hilichurl-berserker');
addRule('dendro', 'hilichurl', 'wooden-shield-hilichurl-guard');
addRule('geo', 'hilichurl', 'rock-shield-hilichurl-guard');
addRule('cryo', 'hilichurl', 'ice-shield-hilichurl-guard');

addRule('pyro', 'hilichurl-shooter', 'pyro-hilichurl-shooter');
addRule('cryo', 'hilichurl-shooter', 'cryo-hilichurl-shooter');
addRule('electro', 'hilichurl-shooter', 'electro-hilichurl-shooter');
addRule('pyro', 'hilichurl-shooter', 'pyro-hilichurl-shooter');

addRule('pyro-slime', 'hilichurl', 'hilichurl-grenadier');
addRule('cryo-slime', 'hilichurl', 'cryo-hilichurl-grenadier');
addRule('electro-slime', 'hilichurl', 'electro-hilichurl-grenadier');

addRule('hydro', 'samachurl', 'hydro-samachurl');
addRule('anemo', 'samachurl', 'anemo-samachurl');
addRule('electro', 'samachurl', 'electro-samachurl');
addRule('dendro', 'samachurl', 'dendro-samachurl');
addRule('cryo', 'samachurl', 'cryo-samachurl');
addRule('geo', 'samachurl', 'geo-samachurl');

// 天赋书
// tag talent-material: "id": "teachings-of-[talent name]" -> "guide-to-[talent name]" -> "philosophies-of-[talent name]"

// 武器突破材料
// tag weapon-material: "ja": "[漆黒の隕鉄]の[一片]"
//                      "notes": "★[#]武器突破素材"

// 掉落物
// tag drop: "notes": "[魔物名]のドロップアイテム (★[#])"
// tag drop-boss: "notes": "[首领名]のドロップアイテム"

// "labels": [
//     "element",
//     "gemstone",
//     "object",
//     "specialty",
//     "food",
//     "enemy",
//     "living-being",
//     "drop",
//     "item",
//     "talent-material",
//     "weapon-material",
//     "enemy-boss",
//     "drop-boss",
//     "weapon",
//     "facility"
// ]

// ------------------------------- LLM Automation -------------------------------

// Idea:
// Generate batches of pairs. Each batch consists of the 210 combinations of 20 candidate ingredients
//       

function getCleanBatch(){
    return {
        "targets": [],
        "candidates": []
    };
}

const MAX_BATCH_SIZE = 30; // 10-30 targets per request
let batch = [];

// element
const list_of_elements = labeled_terms['term_lists'][0];
for(let i = 0, batch_size = 0; i < list_of_elements.length; i++){
    const target = list_of_elements[i];
    if(reachable.has(target)) continue;
    batch.push({
        target
    })
   
}

// while (remaining.size > 0) {
//     const candidates = [];

//     for (const target_id of remaining) {
//         const target = nodesById.get(target_id);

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
