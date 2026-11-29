# Task: settle what the specification leaves open (round {{round}})

Read `docs/brief.md`, `docs/glossary.md` and the three viewpoint papers:

- `.harness/tmp/spec-business.md` (what the business needs)
- `.harness/tmp/spec-risk.md` (what could go wrong)
- `.harness/tmp/spec-feasibility.md` (what is feasible)

Already asked and answered at this stage:

{{answers}}

Before the specification is written, every point that would otherwise be decided by interpretation is decided by the product owner. Find:

- behaviour the papers disagree about;
- statements that two reasonable people would read differently;
- edge cases the tester raised that have more than one sensible outcome;
- cheaper variations or external services the feasibility paper raised, which change what the product owner gets or pays.

Ask every such question that can be answered now, and only those the brief and the earlier answers leave open. Put the concrete example of the situation in `context`. At most 6 questions per round.

{{include:questions}}

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

Done when each point above that is still open has its question. **When nothing is left that needs the product owner, return an empty list.** Write only the result file.
