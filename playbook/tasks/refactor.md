# Task: refactoring {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

You may change only these paths:

{{ticketPaths}}

The one rule that matters: **what the product does must not change in any way.** Same inputs, same outputs, same messages, same errors, same stored data.

How to work:
1. Run the commands in `.harness/checks.json` first and confirm everything passes before you touch anything.
2. Change the structure in small steps, running the tests after each step. If a step breaks a test, undo that step; do not adjust the test to fit.
3. Unit tests may move or be reorganised to follow the code they test, but every behaviour they checked must still be checked. Never delete or weaken an assertion.
4. The QA engineer's acceptance tests in `acceptance/` are not yours to touch. They must pass, unchanged, when you finish.
5. Do not add features, change behaviour "while you are there", or add dependencies.

Read `AGENTS.md` if it exists, then `docs/architecture.md` and `docs/coding-standards.md`, before you start. If the change cannot be made without altering behaviour, or needs files outside the permitted paths, stop and say so by writing `.harness/tmp/escalation.json`:

```json
{"kind":"blocked","reason":"why this cannot be done as described","proposal":"what you suggest instead","paths":["a/file/you/need.ts"]}
```

`paths` is optional: the exact files outside your permitted paths you would need. A check that will not run in your environment (no network port, no browser) is not a reason to stop: the harness runs every check itself afterwards.

Done when the structure described above is in place and every check in `.harness/checks.json` passes with the acceptance tests untouched.
