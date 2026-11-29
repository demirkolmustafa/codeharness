# Task: implement ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

The ticket is done when these approved examples hold. Acceptance tests for them already exist in `acceptance/`, written by the QA engineer:

{{ticketExamples}}

You may change only these paths:

{{ticketPaths}}

## How to work

1. **Orient.** Read `AGENTS.md` if it exists, then `docs/architecture.md` and `docs/glossary.md`, and `docs/ux.md` for anything a person will see or read. Find the module this ticket belongs to and the interface the architecture gives it.
2. **Build in thin slices.** Write one failing unit test for one behaviour, through the module's interface. Write the least code that passes it. Repeat. Each test is shaped by what the last slice taught you, so write them one at a time.
3. **Check.** Run the commands in `.harness/checks.json`. The harness runs them all again afterwards on a clean copy.

Done when every approved example above holds, every behaviour you added has a unit test through its module's interface, and the checks you can run pass.

**A check that will not run where you are working is expected, and you carry on.** Your environment may forbid opening a network port, starting a browser or reaching the internet. The harness runs every check itself afterwards, outside your environment, and sends you the full output if anything fails. Write the code and the tests, run what you can, and finish. Running commands is the harness's job, never the product owner's.

{{include:escalation}}
