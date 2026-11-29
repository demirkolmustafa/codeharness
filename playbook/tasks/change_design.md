# Task: fit a request into the existing design

The product is finished and built to `docs/architecture.md`. The product owner asked for this, and the specification has been updated for it:

{{request}}

The examples that are new or changed:

{{examples}}

Read `AGENTS.md` if it exists, `docs/architecture.md`, the decision records in `docs/adr/`, `docs/coding-standards.md`, and the code the request will touch.

Decide how the request fits. Prefer, in this order: an existing module doing a little more behind the same interface; a new module beside the existing ones; a change to an existing interface, which is the most expensive because every caller changes with it.

{{include:design}}

Then update what the request makes untrue:

1. `docs/architecture.md`: the module table, the data model, the security design and the folder layout, wherever the request changes them.
2. One new decision record in `docs/adr/` if the request forces a real trade-off. Decisions already recorded stand.
3. The project manifest and `.harness/checks.json`, only if the request needs a dependency or a check the project does not have. Keep additions to what the request cannot do without.

Done when a planner could cut tickets for this request from the documents alone, and everything the request does not touch reads as before. Write no application code, and leave `docs/spec.md` and `docs/examples.json` as they are.
