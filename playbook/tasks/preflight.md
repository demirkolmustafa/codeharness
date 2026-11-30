# Task: find out what the team will need from the product owner, before building starts

The plan is approved and building is about to begin. Once it starts, the team should be able to work through the tickets without stopping to ask. Your job is to find, now, everything only the product owner can supply.

The tickets:

{{tickets}}

What the product owner has already told the team:

{{known}}

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/architecture.md` and `docs/ux.md`. Go through the tickets one by one and ask yourself: to build and test this, is there a fact that is not in any document and that no developer may decide alone?

Typical things: the exact name of an account, model or plan to use at an outside service; a price or limit the product must respect; an address or identifier; the exact wording of something users will read where the documents leave it open; a choice between two behaviours the specification does not settle; whether a paid service may be used at all.

Ask only for what all three of these are true of: it is not in any document, it is not a technology choice, and a developer could not reasonably decide it and write it down. Never ask for a password, an API key or any other secret; the product reads those from the environment. Fewer, sharper questions are better; at most 8.

How to write each question, so a non-technical person can answer at a glance:

- `title`: three to six words naming the thing, like a heading. No question mark.
- `context`: one or two short sentences: which part of the product needs it, and where they can find the answer if that is not obvious.
- `question`: the question itself in one plain sentence of at most 25 words.
- `why`: one sentence on what goes wrong or stops without it.
- `options`: only when there is a real choice: 2 to 4 answers, each at most 12 words. Leave it out for a fact they must type.
- `multiple`: only with `options`: `true` when several of them can be true at once, so the owner may tick more than one.
- `recommended`: only with `options`: exactly one of them, copied word for word.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"..."}]}
```

Done when every ticket has been checked for a missing fact. **If nothing is missing, return an empty list.**
