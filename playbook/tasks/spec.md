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
- Out of scope.
- Assumptions. There must be no open questions: every point needing a decision was put to the product owner. If you still had to choose something yourself, list it here with what you chose and why, so the product owner sees it when approving.
- Do not repeat the examples here; refer to them by id.

**2. `{{outputFile}}`**: the key examples, as JSON, exactly in this shape:

```json
{"examples":[{"id":"E1","story":"S1","title":"short name","given":"starting situation","when":"one action","then":"one checkable outcome"}]}
```

Rules for examples:
- Ids are E1, E2, ... Use realistic values, not placeholders.
- One rule per example. Keep the smallest set that pins the behaviour down: a few precise examples beat many vague ones.
- Business language only, using glossary terms. No screens, clicks, database details or implementation steps.
- Include the risk examples that matter. These examples become the acceptance tests and the definition of done; anything not covered here will not be built.

Change only `docs/spec.md`, `{{outputFile}}` and, if a new term is needed, `docs/glossary.md`.
