# Task: continue ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

The ticket is done when these approved examples hold (acceptance tests are in `acceptance/`):

{{ticketExamples}}

You may change only these paths:

{{ticketPaths}}

Earlier work on this ticket is already in the working directory, done in a session you have no memory of. **Start by reading `.harness/tmp/handoff.md`**: it lists what has changed, which checks ran and how they ended, and what was already tried. The full output of each check is in `.harness/tmp/checks/`; search those files for the failure you need instead of guessing. Then look at the actual changes with `git diff main...HEAD`.

What to do next:

{{problem}}

Fix the cause, not the symptom. If this ticket is a refactoring, the product's behaviour must still be exactly what it was before the ticket started. Do not weaken tests or checks. Run the commands in `.harness/checks.json` yourself before finishing.

If you cannot finish within these limits, stop and ask by writing `.harness/tmp/escalation.json`:

```json
{"kind":"spec_change","reason":"what is wrong or impossible","proposal":"what you suggest instead"}
```

`kind` is one of `spec_change`, `new_dependency`, `new_service`, `blocked`.
