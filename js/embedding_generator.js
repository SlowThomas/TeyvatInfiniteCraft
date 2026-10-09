import fs from 'node:fs/promises';

data = JSON.parse(await fs.readFile('./assets/filtered_words.json'));
