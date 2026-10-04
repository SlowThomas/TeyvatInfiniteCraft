console.log("Start Parsing")

import { readFile } from 'node:fs/promises';

let data;
try{
  const response = await fetch(
    'https://dataset.genshin-dictionary.com/words.json'
  );

  data = await response.json();
} catch(error){

  const json = await readFile('../assets/words.json', 'utf8');
  data = JSON.parse(json);
}

console.log(data);

// const zhongli = data.find(x => x.id === 'zhongli');
