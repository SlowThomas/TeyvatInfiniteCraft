import fs from 'node:fs/promises'
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));

function pairKey(a, b){
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}


const seeds = ['pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical'];

const reachable_set = new Set(seeds);
const unused = new Set(data.map(x => x.id));

// Fixed rules
const base_rule = JSON.parse(await fs.readFile('assets/base_rules.json', 'utf8'));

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

for (const s of seeds)
  unused.delete(s);

const reachable = closure(seeds, manualRules);
const remaining = new Set(allNodeIds);

for (const id of reachable)
    remaining.delete(id);

while (remaining.size > 0) {
    const candidates = [];

    for (const targetId of remaining) {
        const target = nodesById.get(targetId);

        const proposal =
            findBestIngredientCandidates(target, reachable);

        candidates.push({
            target,
            proposal,
            score: proposal.score
        });
    }

    // easiest-to-express concepts first
    candidates.sort((a, b) => b.score - a.score);

    const batch = candidates.slice(0, BATCH_SIZE);

    const generated = await generateRecipes(batch);

    for (const rule of generated) {
        if (!valid(rule))
            continue;

        addRule(rule);
        reachable.add(rule.output);
        remaining.delete(rule.output);
    }
}
