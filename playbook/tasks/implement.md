# Task: implement ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

The ticket is done when these approved examples hold. Acceptance tests for them already exist in `acceptance/`, written by the tester:

{{ticketExamples}}

You may change only these paths:

{{ticketPaths}}

Read `docs/architecture.md` and `docs/glossary.md` first, and `docs/ux.md` for anything a person will see or read. The commands in `.harness/checks.json` will be run by the harness afterwards; run them yourself before finishing.

Work test-first with your own unit tests, in small steps.

**If you cannot finish within these limits, stop and ask.** Do not work around it. Write a file `.harness/tmp/escalation.json` and end your work:

```json
{"kind":"spec_change","reason":"what is wrong or impossible","proposal":"what you suggest instead"}
```

`kind` is one of: `spec_change` (an example or acceptance test is wrong, contradictory or impossible), `new_dependency` (you need a package the architecture does not list), `new_service` (you need an external or paid service), `blocked` (anything else only the product owner can decide).
