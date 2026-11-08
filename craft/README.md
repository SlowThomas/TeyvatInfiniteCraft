# Teyvat recipe workbench

An additive replacement for all-pairs generation. Node.js **22 or newer**, standard library only. Run commands from the repository root on Linux, macOS, or Windows. The old `js/`, `assets/`, `lua/`, and `dist/` data are not modified.

## Start with the current project

```sh
node craft/cli.mjs init
node craft/cli.mjs import --base-rule-js js/base_rule_generator.js
node craft/cli.mjs import --file assets/training_responses.jsonl
node craft/cli.mjs import --file assets/training_responses_filler.jsonl
node craft/cli.mjs select --limit 150 --tags element,enemy
node craft/cli.mjs config --rules-file craft/project-rules.json
node craft/cli.mjs config --out workbench/config.json
node craft/cli.mjs review --out workbench/review.jsonl --limit 10000
```

Importing never approves recipes. A symmetric recipe is stored once by stable IDs; competing outputs remain separate candidates. Duplicate imports preserve decisions and add provenance. Identity results (`A+B=A` or `A+B=B`) and unknown terms are skipped with examples in `workbench/last-import.json`. Old confidence values are deliberately not used as acceptance criteria.

`--base-rule-js` extracts literal `addRule('a','b','result')` lines, never executes JavaScript. Dynamic rules are not recovered by this importer. Logs support both `{recipes:[...]}` batches and individual records, with either `target` or `result`.

The provisional selection includes seed terms and candidate derivation prerequisites, up to the requested limit. `--tags` filters desired targets; prerequisites may have other tags. Selection is an aid for finding a coherent slice, **not a quality filter**. You can replace it with a JSON array of IDs:

```sh
node craft/cli.mjs select --ids my-selection.json
```

Edit exported `workbench/config.json` to choose active terms, seeds, explicit game conventions, and evidence. Apply edits with:

```sh
node craft/cli.mjs config --file workbench/config.json
```

The supplied `project-rules.json` establishes two narrow **game conventions**, not a comprehensive canonical lore database. Read and edit them. Config source evidence uses `{ "id": "source-1", "text": "Relevant excerpt or factual description", "source": "URL or local citation" }`. Most current glossary entries have names/tags rather than substantive descriptions; naming alone is insufficient evidence for obscure lore recipes. The model has no browser tool and cannot verify citations. Supply sources or defer the term. Configuration changes invalidate earlier model tasks and review qualification.

## Review existing candidates first

Make two independent task queues:

```sh
node craft/cli.mjs plan --kind critique --limit 200
node craft/cli.mjs plan --kind predict --limit 200
```

Critique sees the recipe and explicit support. The forward test sees the ingredients, vocabulary, game rules and established examples, **not the proposed result, author rationale or critique**. Examples using the same pair are excluded. These are separate requests, not separate guaranteed-independent models; use different models if helpful, and calibrate against real players.

To run model jobs, set `OPENAI_API_KEY` in your shell (the script intentionally does not read `.env`). Choose a model you have access to that supports the Responses API and strict JSON-schema outputs. No model name is hardcoded.

PowerShell:

```powershell
$env:OPENAI_API_KEY = 'your-key'
$env:CRAFT_MODEL = 'your-model-id'
node craft/cli.mjs run --tasks workbench/critique-tasks.jsonl --model $env:CRAFT_MODEL --execute --limit 10 --concurrency 2
node craft/cli.mjs run --tasks workbench/predict-tasks.jsonl --model $env:CRAFT_MODEL --execute --limit 10 --concurrency 2
```

Linux/macOS:

```sh
export OPENAI_API_KEY='your-key'
export CRAFT_MODEL='your-model-id'
node craft/cli.mjs run --tasks workbench/critique-tasks.jsonl --model "$CRAFT_MODEL" --execute --limit 10 --concurrency 2
node craft/cli.mjs run --tasks workbench/predict-tasks.jsonl --model "$CRAFT_MODEL" --execute --limit 10 --concurrency 2
```

`--limit` caps logical requests per invocation; HTTP 429/5xx responses retry up to `--retries 2` by default. `--concurrency` defaults to 2 and is capped at 8. Requests run in bounded groups; a failed group stops subsequent groups after in-flight requests finish and checkpoint. `--max-output 5000` bounds output tokens per request, not input cost. `--timeout 120000` is milliseconds. Do not expect these settings to enforce a dollar budget. No live requests are made by init/import/plan/review/audit/build.

Each completed response is saved before ingestion and reused on rerun. Validated tasks are skipped. Network failures/timeouts are not automatically retried because they may have incurred a charge. If a response was rejected locally, inspect `workbench/responses/TASK_ID.json`; rerunning reuses it rather than paying again. Correct an offline response and ingest it, or deliberately remove that single response checkpoint to request another attempt. Provider refusals/truncated responses fail without publishing data; increasing `--max-output` may help truncation. A process crash between receiving a response and saving it can still cause a repeat call on restart.

The transport follows the official [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create). `--base-url` optionally selects a compatible HTTPS service (or localhost HTTP); that endpoint receives the supplied key and task data. The default is OpenAI. Use a service-specific key when changing endpoints.

For offline processing, each task JSONL line contains `id`, `instructions`, `input`, and `schema`. Supply results as:

```json
{"task_id":"EXACT_TASK_ID","data":{"result":null,"alternatives":[],"reason":"No clear combination."}}
```

That example is for a `predict` task; use the corresponding task's schema for other kinds.

```sh
node craft/cli.mjs ingest --tasks workbench/predict-tasks.jsonl --file results.jsonl
```

The entire ingest file is validated before state is saved. Task hashes prevent accidental edits, and context hashes reject stale jobs after changing rules, active terms, or approved recipes. They are consistency checks, not protection against a malicious editor of the project state.

## Generate missing recipes without filling every pair

```sh
node craft/cli.mjs plan --kind propose --limit 10 --batch 5
```

This creates at most 10 jobs, each containing up to 5 active non-seed targets without an approved recipe. Run or process them offline as above. The model may defer every target. At most three recipes per target are accepted, IDs must be in the selected vocabulary, and cited evidence IDs must exist. Previously considered pair/result combinations are excluded, including rejected ones. New proposals remain unreviewed; regenerate critique/predict queues afterwards.

Plans are capped at 300 active terms to keep context bounded. Grow the project in tested slices rather than passing all 6,819 terms to every request. This implementation uses the complete active vocabulary in each request; it does not load the 100 MB embedding file. A future retrieval layer can supply larger projects, but should not auto-approve recipes.

## Decide what ships

```sh
node craft/cli.mjs review --out workbench/review.jsonl --limit 10000
```

Each row includes recipe IDs, provenance, evidence, model reviews, and whether it meets the current qualification gate. Fill `decision` with `approved`, `rejected`, or `unreviewed`, plus a nonempty `reason`. Blank decisions are ignored. Then:

```sh
node craft/cli.mjs review --file workbench/review.jsonl
```

To make one decision directly:

```sh
node craft/cli.mjs review --ids RECIPE_ID --status rejected --reason "Second ingredient does not contribute"
```

For an explicitly requested bulk acceptance of model-qualified candidates:

```sh
node craft/cli.mjs review --qualified --reason "Accepted after calibrating the review criteria"
```

This requires a supported critique, all four scores at least 3/4, an exact blind prediction, no alternative result, and matching current context hashes. `--min-score` changes the threshold. It is a heuristic, **not proof of quality**. Model generation/review alone never changes approval status. Rejected candidates remain in history. Conflicting approved outputs for one pair are blocked. Reject the old output and approve its replacement in the same decision file.

## Validate, export, and integrate Lua

```sh
node craft/cli.mjs audit
node craft/cli.mjs build --out build/craft-v1
node craft/cli.mjs patch-main --input lua/main_thomas.lua --out build/craft-v1/main.lua
```

Audit reports unreachable terms, closure layers, terminal terms, and ingredient usage. Build blocks unknown/identity recipes, conflicting approved pairs, no approved recipes, and unreachable active terms. Both ingredients must be reachable; isolated cycles do not pass. An active term with no good path must be deferred or given a defensible route. It is not automatically patched with a weak recipe.

Build creates:

| File | Purpose |
| --- | --- |
| `terms.lua` | Selected vocabulary; numeric 0-based keys, localized names, labels, terminal flag |
| `recipes.lua` | Sparse pair lookup, incoming/ingredient indexes, seeds, terminal checks, dynamic hint function |
| `hints.lua` | One acyclic parent per reachable term for compatibility with the earlier hint format |
| `manifest.json` | Stable ID-to-runtime-index mapping and exact published recipes |
| `audit.json` | Validation and progression report |

An absent recipe returns **nil**, not 0; 0 remains a valid term index. `recipes.combine(a,b)` normalizes ingredient order. `recipes.isTerminal(index)` checks whether a term participates in any successful recipe as either input. `recipes.hint(target, knownSet)` uses **all** approved incoming recipes and the current unlock set to return an immediately actionable `{ingredientA, ingredientB, result}` on a shallow route toward the target, or nil if no route exists. It minimizes additional closure layers, not total clicks or human difficulty. Lists inside `recipes` are 1-based for `ipairs`; term indices and `terms.labels` remain 0-based.

`patch-main` creates a new copy, replacing the known base64 reader with the sparse module and replacing hardcoded seed resolution with exported seeds. It verifies the known `terms[resultKey]` guard before unlock/consumption. Failed pairs return before consuming either ingredient and log `[MERGE_FAIL]`. It refuses unfamiliar layouts rather than guessing. It does not install a new hint UI, terminal badge, attempted-pair history, localization UI, or failure animation. The existing UI can call the generated hint/terminal functions when you add those interactions.

Manual integration for a different Lua version:

```lua
local recipeDB = require("recipes")
local function combine(a, b)
    return recipeDB.combine(a, b)
end
-- In the existing merge handler, BEFORE destroying either input:
local resultKey = combine(recA.termIndex, recB.termIndex)
if resultKey == nil then
    return nil -- retain both ingredients; add your failure feedback here
end
```

Also initialize starting unlocks from `recipeDB.seeds`. Import the generated main, terms, and recipes together; old numeric indices cannot be mixed with the new subset. Keep the manifest for migration if you persist unlock indices: convert old index -> old stable ID -> new index, and decide how to handle deferred discoveries. No existing player saves are migrated by these scripts.

Output directories must be new/empty. The default 20,000,000-byte budget counts the five exported files; the final platform package also includes main.lua, UI and any other assets, which you must measure separately. Sparse Lua loading and UI behavior still need real Miliastra testing. The patcher performs structural checks, not a full Lua parse or game execution.

## Other legacy formats

```sh
node craft/cli.mjs import --matrix assets/combination_map.json
node craft/cli.mjs import --binary lua/combinations.bin --term-order exact-runtime-order.json
```

Matrices must be square/symmetric in full `words.json` order. Binary input must match the explicitly supplied JSON array of stable IDs in the **exact old runtime order**. The importer cannot infer or verify historical ordering from length alone. Do not pass the global catalog or assume the current terms order matches old exports. -1/null (matrix) and 65535 (binary) mean missing. Binary values are uint16 little-endian using the existing triangular indexing formula. Importing millions of pairs into a provenance-rich JSON store can use substantial RAM/disk; prefer base rules and generator logs, which retain far more useful candidates per byte.

## Test and demo

```sh
node --test craft/workbench.test.mjs
node craft/demo.mjs
```

The fictional seven-term demo runs completely offline, explicitly approves only its demo recipes, validates reachability and exports Lua to `build/craft-demo/lua`. Give `demo.mjs` a new directory argument to run it again. It never approves the Genshin project database.

The single-writer `.lock` prevents overlapping commands from overwriting state. If a process crashes, verify it is no longer running before deleting only that project's `.lock`. State writes use same-directory temporary files and rename. `workbench/` and `build/` are ignored by Git because they hold runtime state and model responses. Back them up if the review work matters; commit chosen configs/curated recipe inputs under a non-ignored directory when ready.
