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

`kind` is one of: `spec_change` (an approved example is wrong, contradictory or impossible), `test_wrong` (the example is right but an acceptance test written from it is wrong or unreliable; see below), `new_dependency` (you need a package the architecture does not list), `new_service` (you need an external or paid service), `blocked` (anything else only the product owner can decide), `question` (you need information only the product owner has; see below).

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
