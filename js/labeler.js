import fs from 'node:fs/promises'
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));

const label_quantity = {
  "element": 0,
  "gemstone": 0,
  "object": 0,
  "specialty": 0,
  "food": 0,
  "enemy": 0,
  "living-being": 0,
  "drop": 0,
  "item": 0,
  "talent-material": 0,
  "weapon-material": 0,
  "enemy-boss": 0,
  "drop-boss": 0,
  "weapon": 0,
  "facility": 0,
};

for (const item of data){
  tag_match_loop: for (const tag in label_quantity){
    for (const item_tag of item['tags']){
      if(tag === item_tag){
        label_quantity[tag]++;
        break tag_match_loop;
      }
    }
  }
}

for (const tag in label_quantity){
  console.log(`Label \"${tag}\" contains ${label_quantity[tag]} terms.`);
}

// sort terms
const terms_of_label = {
  "element": [],
  "gemstone": [],
  "object": [],
  "specialty": [],
  "food": [],
  "enemy": [],
  "living-being": [],
  "drop": [],
  "item": [],
  "talent-material": [],
  "weapon-material": [],
  "enemy-boss": [],
  "drop-boss": [],
  "weapon": [],
  "facility": [],
}

var acc = 0
const period = 500

for (const item of data){
  tag_match_loop: for (const tag in label_quantity){
    for (const item_tag of item['tags']){
      if(tag === item_tag){
        terms_of_label[tag].push(item.id);
        if(acc == period){
          console.log(item.id);
          acc = 0;
        }
        acc++;
        break tag_match_loop;
      }
    }
  }
}

for (const label in terms_of_label){
  terms_of_label[label].sort();
}

const labeled_terms = {
  "labels": [
    "element",
    "gemstone",
    "object",
    "specialty",
    "food",
    "enemy",
    "living-being",
    "drop",
    "item",
    "talent-material",
    "weapon-material",
    "enemy-boss",
    "drop-boss",
    "weapon",
    "facility",
  ],
  "term_lists": []
}

for (const label of labeled_terms['labels']){
  labeled_terms['term_lists'].push([...terms_of_label[label]]);
}

const output_path = './assets/labeled_terms.json'
await fs.writeFile(
  output_path,
  JSON.stringify(labeled_terms, null, 2),
  'utf8'
);

console.log(`Labeled terms written to ${output_path}`);
