import fs from 'node:fs/promises';

let data;
try {
  const response = await fetch(
    'https://dataset.genshin-dictionary.com/words.json'
  );

  data = await response.json();
} catch (error) {

  const json = await fs.readFile('./assets/words.json', 'utf8');
  data = JSON.parse(json);
}

// let tags = new Set();

// for (const item of data) {
//   if (!('tags' in item))
//     continue
//   for (const tag of item['tags']) {
//     tags.add(tag);
//   }
// }

// for (let tag of tags) {
//   console.log(tag);
// }

const filter_tags = [
  // "artifact", // consider
  // "fontaine",
  // "character-sub",
  // "liyue",
  // "fatui",
  // "snezhnaya",
  // "title",
  // "character-main", // consider
  // "natlan",
  // "event",
  // "nodkrai",
  // "domain",
  "drop",
  "facility",
  "item",
  // "location",
  // "organization",
  // "quest-meeting-point",
  "specialty",
  "talent-material",
  "weapon-material",
  "weapon",
  // "sword",
  // "claymore",
  // "polearm",
  // "bow",
  // "catalyst",
  "enemy",
  // "enemy-legend",
  "food",
  "living-being",
  // "quest-archon",
  // "quest-world",
  // "sumeru",
  // "inazuma",
  "element",
  // "mondstadt",
  // "quest-story",
  "drop-boss",
  "enemy-boss",
  // "sereniteapot",
  "object",
  // "quest-selenic",
  // "dragonspine",
  // "khaenriah",
  // "dialogue",
  // "quest-daily",
  // "how-to-call", // consider
  // "artifact-piece",
  "gemstone",
  // "quest-random",
  // "quest-tribal"
];

let filter_items = [];

const MAX_NAME_LENGTH = 25;
for(const item of data){
  if(!('tags' in item))
    continue;
  search_loop: for(const tag of item['tags']){
    for(const test_tag of filter_tags){
      if(tag === test_tag){
        if(item['en'].length > MAX_NAME_LENGTH || item['ja'].length > MAX_NAME_LENGTH || item['zhCN'].length > MAX_NAME_LENGTH || item['zhTW'].length > MAX_NAME_LENGTH)
          break search_loop;
        filter_items.push(item);
        break search_loop;
      } 
    }
  }
}

console.log(`Selected ${filter_items.length} items.`);

const output_path = './assets/filtered_words.json'
await fs.writeFile(
  output_path,
  JSON.stringify(filter_items, null, 2),
  'utf8'
);

console.log(`Items written to ${output_path}`);

const index_of_term = {};

for(let i = 0; i < data.length; i++){
    index_of_term[data[i]['id']] = i;
}

await fs.writeFile(
  './assets/term_index_map.json',
  JSON.stringify(index_of_term, null, 2),
  'utf8'
);

console.log('Written term to index mappings to assets/term_index_map.json');
