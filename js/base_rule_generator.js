import fs from 'node:fs/promises'
const data = JSON.parse(await fs.readFile('assets/words.json', 'utf8'));
const filtered_words = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));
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
const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical', 'slime', 'hilichurl'];

const index_of_term = JSON.parse(await fs.readFile('assets/term_index_map.json', 'utf8'));

const number_of_terms = Object.keys(index_of_term).length;

const combination_result_of = Array.from({ length: number_of_terms }, () => Array(number_of_terms).fill(-1));

function addRule(a, b, result){
    combination_result_of[index_of_term[a]][index_of_term[b]] = index_of_term[result];
    combination_result_of[index_of_term[b]][index_of_term[a]] = index_of_term[result];
}

// ------------------------------- Fixated semantics -------------------------------

// 元素反应

addRule("pyro", "electro", "overloaded");
addRule("pyro", "dendro", "burning");
addRule("hydro", "electro", "electro-charged");
addRule("hydro", "cryo", "frozen");
addRule("cryo", "pyro", "melt");
addRule("cryo", "electro", "superconduct");
addRule("pyro", "hydro", "vaporize");
addRule("dendro", "hydro", "bloom");
addRule("bloom", "electro", "sprawling-shot");
addRule("dendro", "electro", "catalyze");
addRule("pyro", "anemo", "swirl");
addRule("electro", "anemo", "swirl");
addRule("hydro", "anemo", "swirl");
addRule("cryo", "anemo", "swirl");
addRule("pyro", "geo", "crystalize");
addRule("electro", "geo", "crystalize");
addRule("hydro", "geo", "crystalize");
addRule("cryo", "geo", "crystalize");

// 原魔
// tag "enemy": "id": "[enemy name]" -> "[]-[element name]-[enemy name]"
addRule('pyro', 'slime', 'pyro-slime');
addRule('hydro', 'slime', 'hydro-slime');
addRule('anemo', 'slime', 'anemo-slime');
addRule('geo', 'slime', 'geo-slime');
addRule('cryo', 'slime', 'cryo-slime');
addRule('electro', 'slime', 'electro-slime');
addRule('dendro', 'slime', 'dendro-slime');

addRule('pyro-slime', 'pyro-slime', 'large-pyro-slime');
addRule('hydro-slime', 'hydro-slime', 'large-hydro-slime');
addRule('anemo-slime', 'anemo-slime', 'large-anemo-slime');
addRule('geo-slime', 'geo-slime', 'large-geo-slime');
addRule('cryo-slime', 'cryo-slime', 'large-cryo-slime');
addRule('electro-slime', 'electro-slime', 'large-electro-slime');
addRule('dendro-slime', 'dendro-slime', 'large-dendro-slime');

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

for(const item of filtered_words){
    if(item['id'].startsWith('teachings-of-')){
        const talent_name = item['id'].substring(13);
        addRule(item['id'], item['id'], `guide-to-${talent_name}`);
        addRule(`guide-to-${talent_name}`, `guide-to-${talent_name}`, `philosophies-of-${talent_name}`);
    }
}

// 武器突破材料
// tag weapon-material: "ja": "[漆黒の隕鉄]の[一片]"
//                      "notes": "★[#]武器突破素材"

const weapon_material_series = new Set();
const weapon_material_series_sets = {};
for(const item of filtered_words){
    for(const tag of item['tags']){
        if(tag === 'weapon-material'){
            const series_name = item['ja'].substring(0, item['ja'].lastIndexOf('の'));
            if(!weapon_material_series.has(series_name)){
                weapon_material_series.add(series_name);
                weapon_material_series_sets[series_name] = new Array(4).fill(undefined);
            }
            const rank = +item['notes'][1] - 2;
            weapon_material_series_sets[series_name][rank] = item['id'];
        }
    }
}
// console.log(weapon_material_series_sets);
for(const list of Object.values(weapon_material_series_sets)){
    for(let i = 0; i < list.length - 1; i++){
        if(list[i] === undefined || list[i + 1] === undefined) continue;
        addRule(list[i], list[i], list[i + 1]);
    }
}

// 掉落物
// tag drop: "notes": "[魔物名]のドロップアイテム (★[#])"
// tag drop-boss: "notes": "[首领名]のドロップアイテム"

const enemy_source_series = new Set();
const enemy_source_series_sets = {};
for(const item of filtered_words){
    if(!('notes' in item)) continue;
    for(const tag of item['tags']){
        if(tag === 'drop' && item['notes'].indexOf('のドロップアイテム (') != -1){
            const enemy_source = item['notes'].substring(0, item['notes'].lastIndexOf('の'));
            if(!enemy_source_series.has(enemy_source)){
                enemy_source_series.add(enemy_source);
                enemy_source_series_sets[enemy_source] = new Array(3).fill(undefined);
            }
            const rank = +item['notes'][item['notes'].length - 2] - 2;
            enemy_source_series_sets[enemy_source][rank] = item['id'];
        }
    }
}
for(const list of Object.values(enemy_source_series_sets)){
    for(let i = 0; i < list.length - 1; i++){
        if(list[i] === undefined || list[i + 1] === undefined) continue;
        addRule(list[i], list[i], list[i + 1]);
    }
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

console.log("  base_combination_map.json");
await fs.writeFile(
  './assets/base_combination_map.json',
  JSON.stringify(combination_result_of, null, 2),
  'utf8'
);

console.log("  label_depth_map.json");
await fs.writeFile(
  './assets/label_depth_map.json',
  JSON.stringify(label_depth, null, 2),
  'utf8'
);

console.log("Files generated.")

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

// function getCleanBatch(){
//     return {
//         "targets": [],
//         "candidates": []
//     };
// }

// const MAX_BATCH_SIZE = 30; // 10-30 targets per request
// let batch = [];

// // element
// const list_of_elements = labeled_terms['term_lists'][0];
// for(let i = 0, batch_size = 0; i < list_of_elements.length; i++){
//     const target = list_of_elements[i];
//     if(reachable.has(target)) continue;
//     batch.push({
//         target
//     })
   
// }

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
