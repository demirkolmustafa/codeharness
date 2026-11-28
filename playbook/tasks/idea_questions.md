# Task: settle the ideas the product owner chose to build now (round {{round}})

The product owner looked at your suggestions and chose to add these to this version:

{{ideas}}

Already asked and answered about them:

{{answers}}

Read `docs/brief.md`, `docs/spec.md` and `docs/glossary.md`. Before these ideas can be written into the specification as examples, every decision they open must be made by the product owner, not assumed: what exactly the user can do, the limits, what happens in the awkward cases, how each idea fits with what is already specified, and anything it changes about data, privacy or cost.

Ask every such question that can be answered now. A question that depends on an answer you have not heard yet belongs to a later round. Do not repeat anything already answered or already settled by the brief or the specification, and never ask the product owner to choose technology. At most 6 questions per round.

How to write each question, so a non-technical person can read it at a glance:

- `title`: three to six words naming the decision, like a heading. No question mark.
- `context`: only if needed, one or two short sentences of background, including which idea it is about.
- `question`: the question itself in one plain sentence of at most 25 words.
- `why`: one sentence on what changes depending on the answer.
- `options`: 2 to 4 answers, each at most 12 words. Do not add an "other" option; the form has one.
- `recommended`: exactly one of the options, copied word for word.

**When nothing is left that needs the product owner, return an empty list.**

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

Do not create any other file.
