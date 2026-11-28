# Task: settle what the specification leaves open (round {{round}})

Read `docs/brief.md`, `docs/glossary.md` and the three viewpoint papers:

- `.harness/tmp/spec-business.md` (what the business needs)
- `.harness/tmp/spec-risk.md` (what could go wrong)
- `.harness/tmp/spec-feasibility.md` (what is feasible)

Already asked and answered at this stage:

{{answers}}

Before the specification is written, every point that would otherwise be decided by interpretation must be decided by the product owner. Find:

- behaviour the papers disagree about;
- statements that two reasonable people would read differently;
- edge cases the tester raised that have more than one sensible outcome;
- cheaper variations or external services the feasibility paper raised, which change what the product owner gets or pays.

Ask every such question that can be answered now. Leave out anything the brief or an earlier answer already settles, and anything that is purely a technical choice. Put the concrete example of the situation in `context`. At most 6 questions per round.

**When nothing is left that needs the product owner, return an empty list.**

How to write each question, so a non-technical person can read it at a glance:

- `title`: three to six words naming the decision, like a heading. No question mark.
- `context`: only if needed, one or two short sentences of background: what they said earlier, or what the situation is. Leave it out when the question stands alone.
- `question`: the question itself in one plain sentence of at most 25 words. Never put background in here.
- `why`: one sentence on what changes depending on the answer.
- `options`: 2 to 4 answers, each at most 12 words, each a complete answer that does not need the others to make sense. Do not add an "other" option; the form has one.
- `recommended`: exactly one of the options, copied word for word.

One decision per question. If you are asking two things, write two questions.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

Do not create any other file.
