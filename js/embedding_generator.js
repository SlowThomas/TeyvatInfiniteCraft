import fs from 'node:fs/promises';

const data = JSON.parse(await fs.readFile('./assets/filtered_words.json'));
const index_of_term = JSON.parse(await fs.readFile('./assets/'))

import OpenAI from "openai"
const client = new OpenAI();

console.log(client.getAPIList)

const embeddings = [];


