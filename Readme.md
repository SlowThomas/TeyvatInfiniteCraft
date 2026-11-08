# Teyvat Infinite Craft

The new curated-recipe workflow is documented in [craft/README.md](craft/README.md).
Start with `node craft/cli.mjs help` or run the offline demo with `node craft/demo.mjs`.

# Idea

Scrape all terms in Genshin Impact through preferrably official sources.

Store word associations in a 2D matrix `map`:
`map[term_1][term_2] = resultant_term`

Construct the map with a LLM model.

More details in the [Algorithm Description Page](Algorithm.md)
