import fs from 'node:fs/promises';
const data = JSON.parse(await fs.readFile('assets/filtered_words.json', 'utf8'));

let max_length = 0;
let max_string = undefined;
for (const item of data){
  if(item['en'].length > max_length){
    max_string = item['en'];
    max_length = max_string.length;
  }
  if(item['ja'].length > max_length){
    max_string = item['ja'];
    max_length = max_string.length;
  }
  if(item['zhCN'].length > max_length){
    max_string = item['zhCN'];
    max_length = max_string.length;
  }
  if(item['zhTW'].length > max_length){
    max_string = item['zhTW'];
    max_length = max_string.length;
  }
}

console.log(max_string);

const filter_length = 25;
const long_words = [];
let acc = 0;
for (const item of data){
  if(item['en'].length > filter_length){
    acc++;
    long_words.push(item['en']);
  }
  if(item['ja'].length > filter_length){
    acc++;
    long_words.push(item['ja']);
  }
  if(item['zhCN'].length > filter_length){
    acc++;
    long_words.push(item['zhCN']);
  }
  if(item['zhTW'].length > filter_length){
    acc++;
    long_words.push(item['zhTW']);
  }
}

console.log(acc);
console.log(long_words);
