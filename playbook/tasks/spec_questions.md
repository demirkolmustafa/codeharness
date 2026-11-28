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

Ask every such question that can be answered now. Leave out anything the brief or an earlier answer already settles, and anything that is purely a technical choice. Phrase each question in plain language with a concrete example of the situation, a reason it matters, and 2 to 4 options with the one you recommend. At most 6 questions per round.

**When nothing is left that needs the product owner, return an empty list.**

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

Do not create any other file.
