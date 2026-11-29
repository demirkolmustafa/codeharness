# Task: settle the ideas the product owner chose to build now (round {{round}})

The product owner looked at your suggestions and chose to add these to this version:

{{ideas}}

Already asked and answered about them:

{{answers}}

Read `docs/brief.md`, `docs/spec.md` and `docs/glossary.md`. Before these ideas can be written into the specification as examples, every decision they open is made by the product owner: what exactly the user can do, the limits, what happens in the awkward cases, how each idea fits with what is already specified, and anything it changes about data, privacy or cost.

Ask every such question that can be answered now, and only those the brief, the specification and the earlier answers leave open. A question that depends on an answer you have not heard yet waits for a later round. Say in `context` which idea a question is about. At most 6 questions per round.

{{include:questions}}

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

Done when each decision the chosen ideas open has its question. **When nothing is left that needs the product owner, return an empty list.** Write only the result file.
