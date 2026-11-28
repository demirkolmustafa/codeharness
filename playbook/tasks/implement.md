# Task: implement ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

The ticket is done when these approved examples hold. Acceptance tests for them already exist in `acceptance/`, written by the tester:

{{ticketExamples}}

You may change only these paths:

{{ticketPaths}}

Read `docs/architecture.md` and `docs/glossary.md` first, and `docs/ux.md` for anything a person will see or read. The commands in `.harness/checks.json` will be run by the harness afterwards; run them yourself before finishing.

Work test-first with your own unit tests, in small steps.

**If a check will not run where you are working, that is not a reason to stop.** Your environment may forbid opening a network port, starting a browser or reaching the internet. The harness runs every check itself afterwards, in a clean copy outside your environment, and sends you the full output if anything fails. So: write the code and the tests, run what you can, and finish. Never ask the product owner to run a command for you.

**If you cannot finish within these limits, stop and ask.** Do not work around it. Write a file `.harness/tmp/escalation.json` and end your work:

```json
{"kind":"spec_change","reason":"what is wrong or impossible","proposal":"what you suggest instead","paths":["a/file/you/need.ts"]}
```

`kind` is one of: `spec_change` (an example or acceptance test is wrong, contradictory or impossible), `new_dependency` (you need a package the architecture does not list), `new_service` (you need an external or paid service), `blocked` (anything else only the product owner can decide).

`paths` is optional: list the exact files or folders outside your permitted paths that you need to change, and say why in `reason`. If the product owner approves, you will be allowed to change them. Ask only for what the ticket truly cannot be done without.
