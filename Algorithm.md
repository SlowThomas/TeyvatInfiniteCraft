Yes. At \(n=1000\), you're looking at

$$
\binom{1000}{2}=499{,}500
$$

unordered pairs (or \(500{,}500\) if self-combinations \(x+x\) are included). That's large, but very manageable as an offline dataset-generation problem.

The important distinction is that **you don't really need an LLM capable of remembering 499,500 pairs in one context**. You need a strong LLM API that you can call repeatedly, with each request handling a batch of pairs and returning a constrained answer.

### What I'd use

For this particular task, I'd look primarily at **GPT-class models, Claude, or Gemini with structured outputs**. All three now have mechanisms for constraining outputs to schemas; OpenAI's Structured Outputs, for example, can enforce a JSON Schema rather than merely asking the model to produce JSON. ([OpenAI Developers][1])

But I would **not** ask the model:

> "Here are 1000 words. Generate the entire 499,500-entry mapping."

Instead, partition the problem.

For example:

```text
wordbase = [w0, w1, ..., w999]

batch 0:
    (w0,w1)
    (w0,w2)
    ...
    (w0,w100)

batch 1:
    ...

...
```

Have each request return something like:

```json
[
  {"a": "fire", "b": "water", "result": "steam"},
  {"a": "fire", "b": "earth", "result": "lava"},
  ...
]
```

with `result` constrained to your **1000-word vocabulary**.

That last part is particularly valuable: Structured Outputs can enforce the *form* of the answer, but you should still validate the semantics yourself. Structured output does not mean the model's selected word is necessarily a good combination. ([Logic][2])

---

## The surjectivity requirement changes the algorithm

This is actually the more interesting part.

You want a function

$$
f: \binom{W}{2}\rightarrow W
$$

where

$$
|W|=1000
$$

and you want

$$
\operatorname{im}(f)=W.
$$

In other words, **every word needs to appear as the result of at least one pair**.

I would therefore **not let the LLM independently choose all 499,500 outputs**.

Instead, use a two-stage construction.

### Stage 1 — LLM generates candidate mappings

For each pair:

$$
(a,b)\rightarrow
\{c_1,c_2,\ldots,c_k\}
$$

with scores/reasons.

For example:

```text
fire + water
    steam      0.94
    rain       0.37
    ocean      0.12
```

Your program stores these candidates.

### Stage 2 — optimization chooses the actual mapping

Now you have a constrained assignment problem:

$$
f(a,b)\in C_{a,b}
$$

subject to

$$
\forall w\in W,\quad
\exists(a,b):f(a,b)=w.
$$

You can solve this **without an LLM**.

In fact, this is where I would enforce surjectivity.

---

## An even better approach

I would reverse the generation process slightly.

First ask the LLM to produce **good incoming recipes for every word**:

```text
steam ← fire + water
lava  ← earth + fire
ocean ← water + water
...
```

You only need to guarantee approximately 1000 pairs here.

Then mark those pairs as fixed:

```text
fire + water  → steam      [locked]
earth + fire  → lava       [locked]
water + water → ocean      [locked]
```

Now you have:

$$
1000 \text{ required outputs}
$$

and roughly

$$
499{,}500-1000
$$

remaining pairs that can be filled by another generation pass.

This makes surjectivity **guaranteed by construction**, rather than hoping that an LLM happens to use all 1000 words.

---

## The resulting architecture

I'd build it roughly like this:

```text
                    1000-word vocabulary
                             │
             ┌───────────────┴───────────────┐
             │                               │
       "Give each word                Generate candidate
        an incoming recipe"            results for pairs
             │                               │
             ▼                               ▼
       1000 guaranteed                 ~499k pair candidates
          mappings                           │
             │                               │
             └───────────────┬───────────────┘
                             ▼
                     Constraint solver
                             │
                  ┌──────────┴──────────┐
                  │                     │
              surjective            quality
                  │                     │
                  └──────────┬──────────┘
                             ▼
                    Final recipe table
```

This also gives you a very useful property: **you can regenerate the "creative" layer without changing the mathematical validity of your game.**

### One more important consideration

I wouldn't necessarily use the largest/most expensive model for all 499,500 pairs.

A much better pipeline would be:

**strong model → generate a representative/candidate recipe set**

then

**cheaper model → fill/score the huge remainder**

then

**strong model → review questionable or high-impact recipes**

and finally your own code verifies:

```text
✓ result ∈ vocabulary
✓ every pair has exactly one result
✓ every vocabulary item has ≥1 incoming pair
✓ a+b == b+a
✓ no malformed entries
```

So the LLM is essentially your **semantic oracle**, while your program owns the actual combinatorial constraints.

For a 1,000-word base, I think this is substantially more robust than trying to find a single LLM with a gigantic context window.

[1]: https://developers.openai.com/api/docs/guides/structured-outputs?utm_source=chatgpt.com "Structured model outputs | OpenAI API"
[2]: https://logic.inc/resources/structured-outputs-guide?utm_source=chatgpt.com "Structured outputs: JSON Schema, OpenAI, Claude, Gemini | Logic"
