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

**If a check will not run where you are working, that is not a reason to stop.** Your environment may forbid opening a network port, starting a browser or reaching the internet. The harness runs every check itself afterwards, in a clean copy outside your environment, and sends you the full output if anything fails. So: write the code and the tests, run what you can, and finish. Never ask the product owner to run a command for you.

If you cannot finish within these limits, stop and ask by writing `.harness/tmp/escalation.json`:

```json
{"kind":"spec_change","reason":"what is wrong or impossible","proposal":"what you suggest instead","paths":["a/file/you/need.ts"]}
```

`kind` is one of `spec_change`, `test_wrong` (the example is right but an acceptance test written from it is wrong or unreliable; see below), `new_dependency`, `new_service`, `blocked`, or `question` (you need information only the product owner has; see below).

`paths` is optional: list the exact files or folders outside your permitted paths that you need to change, and say why in `reason`. If the product owner approves, you will be allowed to change them. Ask only for what the ticket truly cannot be done without.

**If what you need is information, not permission, use `kind: "question"`.** Examples: an account name, a model name, a price, a web address, a choice between two wordings. The product owner sees one answer box per item in `questions` and types the value in. Write it like this:

```json
{"kind":"question","reason":"One or two plain sentences: what you need and what it is for, in terms of the product.","questions":[{"question":"One thing to supply, asked as a short question.","why":"What happens in the product because of it.","example":"what a good answer looks like"}]}
```

Rules for anything the product owner reads here (`reason`, `proposal`, `questions`):

- The product owner is not a programmer and has not read the code. Write for a person who knows the product, not how it is built.
- Short sentences, one idea each. Say first what you need from them, then why.
- No function names, file paths, variable names or internal terms. Say "the model the product sends text to", not `MODEL_ID`. Where an exact term is unavoidable, explain it in a few words.
- One question per item, never two joined by "and". Say where they can find the answer if that is not obvious, and give an example.
- Never ask for a password, an API key or any other secret.
- Before asking, read the ticket above for answers the product owner has already given. Never ask for the same thing twice.

**If an acceptance test itself is wrong, use `kind: "test_wrong"`.** You may not edit the QA engineer's tests, and you must not keep trying to. Raise it instead when you have evidence that the test fails for a reason that is not the product: it fails with your code switched off, it gives different results on identical runs, it checks something the example does not say, or it depends on timing or on the machine. In `reason` name the test and give the evidence you saw. In `proposal` say what the test should check to match its example. If the product owner agrees, the QA engineer rewrites the test; you do not.
