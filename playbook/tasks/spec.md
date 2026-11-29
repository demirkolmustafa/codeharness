# Task: write the agreed specification

Read `docs/brief.md` and `docs/glossary.md`. If they exist, also read the three viewpoint papers and weigh all of them:

- `.harness/tmp/spec-business.md` (what the business needs)
- `.harness/tmp/spec-risk.md` (what could go wrong)
- `.harness/tmp/spec-feasibility.md` (what is feasible)

The product owner's decisions on the points the viewpoints left open:

{{answers}}

These decisions are final; follow them exactly.

{{feedback}}

Produce two files.

**1. `docs/spec.md`**
- User stories, numbered S1, S2, ...
- Non-functional requirements with checkable targets.
- Out of scope. If `docs/ideas.md` exists, anything it lists for a later version is out of scope for this one; say so in one line and point to that file.
- Unsettled points: {{openPolicy}}
- Refer to the examples by id; their text lives in the second file only.

**2. `{{outputFile}}`**: the key examples and the signs of success, as JSON, exactly in this shape:

```json
{"examples":[{"id":"E1","story":"S1","title":"short name","given":"starting situation","when":"one action","then":"one checkable outcome"}],"outcomes":[{"statement":"what the owner said success looks like","measure":"how it is measured","examples":["E4"]}]}
```

`examples`:
- Ids are E1, E2, ... Use realistic values.
- One rule per example. Keep the smallest set that pins the behaviour down: a few precise examples beat many vague ones.
- Business language, using glossary terms: what the product does for its user. Screens, clicks, stored data and implementation steps belong to later stages.
- Include the risk examples that matter. These examples become the acceptance tests and the definition of done; anything they leave out will not be built.

`outcomes`: the signs of success from the section "What success looks like" in `docs/brief.md`, at most five. For each, `statement` in the owner's words and `measure` saying exactly how it is measured. Wherever a test can prove one (a time limit, a count, a result), write an example for it and list that example's id in `examples`. Where only a person can judge it ("feels simple"), leave `examples` empty.

Done when every story has examples for its ordinary case, its boundary and its refusal, every owner decision above is visible in an example or a requirement, and every example has one action and one outcome a test could check. Change only `docs/spec.md`, `{{outputFile}}` and, if a new term is needed, `docs/glossary.md`.
