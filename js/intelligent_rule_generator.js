import fs from 'node:fs/promises';
import FastPriorityQueue from 'fastpriorityqueue';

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

const combination_result_of = JSON.parse(await fs.readFile('assets/combination_map.json', 'utf8'));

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

const embeddings = JSON.parse(await fs.readFile('assets/embeddings.json', 'utf8'));
const term_index_to_embedding = new Map();
for(let i = 0; i < embeddings['indices'].length; i++){
  term_index_to_embedding.set(embeddings['indices'][i], embeddings['embeddings'][i]);
}

// console.log(term_index_to_embedding);
function dot_prod(a, b){
  let result = 0;
  for(let i = 0; i < a.length; i++){
    result += a[i] * b[i];
  }
  return result;
}

const label_description = {
  "element": "Prefer elemental substances, reactions, forces, or concepts.",
  "gemstone": "Prefer element + mineral/gem/material relationships.",
  "object": "Prefer physical composition, function, or recognizable object relationships.",
  "specialty": "Prefer region + plant/object/material or ecological relationships.",
  "food": "Prefer ingredient + ingredient, ingredient + cooking method, or known dish associations.",
  "enemy": "Prefer creature + element, creature + faction, environment + creature, etc.",
  "living-being": "Prefer species, habitat, biological, elemental, or lore relationships.",
  "drop": "Prefer source enemy + body/material/component relationships.",
  "item": "Broad category; prefer the item's actual function or origin rather than generic associations.",
  "talent-material": "Prefer region/domain + concept/material relationships.",
  "weapon-material": "Prefer mineral/material + processing/region relationships.",
  "enemy-boss": "Prefer base creature/faction + element/title/location.",
  "drop-boss": "Strongly prefer boss/source + material/theme.",
  "weapon": "Prefer weapon type + material/element/character/faction/theme.",
  "facility": "Prefer location + function, institution + purpose, or region + structure."
}

const REQUEST_BATCH_SIZE = 20;
const CANDIDATE_COUNT = 20;

let training_batch = [];

let input_counts = {};
let batch_input_counts = {};

for(const list of labeled_terms['term_lists']){
  for(const term of list){
    const term_index = index_of_term[term];
    if(reachable.has(term_index))
      continue;
    const candidates = [];
    const pq = new FastPriorityQueue((a, b) => dot_prod(term_index_to_embedding[a], term_index_to_embedding[term_index]) < dot_prod(term_index_to_embedding[b], term_index_to_embedding[term_index]));
    for(const reachable_term_index of reachable){
      pq.add(reachable_term_index);
      if(pq.size > CANDIDATE_COUNT)
        pq.poll();
    }
    while(!pq.isEmpty()){
      candidates.push(pq.poll());
    }

    const input_pairs = [];
    for(let i = candidates.length - 1; i >= 0; i--){
      for(let j = i; j >= 0; j--){
        if(combination_result_of[candidates[i]][candidates[i]] == -1)
          input_pairs.push([data[candidates[i]]['en'], data[candidates[j]]['en']]);
      }
    }

    const quest = {
      "target": term,
      "pairs": input_pairs
    };

    for(index of candidates){
      if(!(data[index]['en'] in input_counts))
        input_counts[data[index]['en']] = 0;
      batch_input_counts[data[index]['en']] = input_counts[data[index]['en']];
    }

    training_batch.push(quest);
    if(training_batch.length > REQUEST_BATCH_SIZE){
      /*
        Rule: You are constructing crafting recipes for a Genshin Impact–themed Infinite Craft game.

        Each recipe has the form:

        {input_a, input_b} -> target

        The two inputs are unordered, so:

        A + B = B + A

        Your task is to choose exactly one input pair for each supplied TARGET.

        LABEL BEING GENERATED:
        {{LABEL}}

        LABEL DESCRIPTION:
        {{LABEL_DESCRIPTION}}

        TARGET TERMS:
        {{TARGETS_JSON}}

        AVAILABLE INPUT TERMS:
        {{AVAILABLE_INPUTS_JSON}}

        INPUT USAGE COUNTS:
        {{INPUT_USAGE_COUNTS_JSON}}

        Rules:

        1. Every input must come exactly from AVAILABLE INPUT TERMS.
        2. The output must be exactly the corresponding target term.
        3. Inputs are unordered. Treat [A, B] and [B, A] as the same pair.
        4. A self-pair [A, A] is allowed, but use it only when it is semantically natural.
        5. Prefer recipes that a player could reasonably understand after discovering them.
        6. Prefer direct semantic relationships over vague associations.
        7. Prefer, in order:
           a. literal composition or transformation,
           b. canonical Genshin relationship,
           c. category or subtype relationship,
           d. strong thematic association,
           e. wordplay or indirect association.
        8. Do not repeatedly use a small number of generic inputs when better alternatives exist.
        9. Consider INPUT USAGE COUNTS. When two recipes are similarly good, prefer the pair whose ingredients have been used less often.
        10. Do not choose an input merely because its name shares a word with the target unless the relationship also makes semantic sense.
        11. Do not invent terminology outside the supplied vocabulary.
        12. Each target must receive exactly one pair.
        13. Different targets must not receive the same unordered input pair.
        14. The recipe should make sense specifically for the supplied label.

        Return JSON only, with this exact structure:

        [
          {
            "target": "TARGET_ID",
            "a": "INPUT_ID",
            "b": "INPUT_ID",
            "relation": "composition | transformation | subtype | genshin-lore | association | wordplay",
            "confidence": 0.0
          }
        ]

        The confidence value must be between 0 and 1.

        Before selecting a pair, internally compare several plausible alternatives. Return only the final JSON, not your reasoning.
      */
    }
  }
}



