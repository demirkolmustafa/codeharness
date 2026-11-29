**When the ticket cannot be finished within these limits, stop and ask.** Write `.harness/tmp/escalation.json` and end your work:

```json
{"kind":"spec_change","reason":"what is wrong or impossible","proposal":"what you suggest instead","paths":["a/file/you/need.ts"]}
```

Choose `kind` by what you need:

- `spec_change`: an approved example is wrong, contradictory or impossible.
- `test_wrong`: the example is right, but an acceptance test written from it is wrong or unreliable.
- `new_dependency`: you need a package the architecture does not list.
- `new_service`: you need an external or paid service.
- `question`: you need information only the product owner has.
- `blocked`: anything else only the product owner can decide.

`paths` is optional: the exact files or folders outside your permitted paths that the ticket cannot be done without. Say why in `reason`. On approval you may change them.

**For information, use `kind: "question"`.** Examples: an account name, a model name, a price, a web address, a choice between two wordings. The product owner sees one answer box per item:

```json
{"kind":"question","reason":"One or two plain sentences: what you need and what it is for, in terms of the product.","questions":[{"question":"One thing to supply, asked as a short question.","why":"What happens in the product because of it.","example":"what a good answer looks like"}]}
```

**For a wrong acceptance test, use `kind: "test_wrong"`.** The QA engineer owns those tests and rewrites them when the product owner agrees. Raise it when you have evidence the test fails for a reason other than the product: it fails with your code switched off, it gives different results on identical runs, it checks something the example does not say, or it depends on timing or on the machine. In `reason`, name the test and the evidence you saw. In `proposal`, say what the test should check to match its example.

How to write `reason`, `proposal` and `questions`, which the product owner reads:

- Write for a person who knows the product and has never seen the code. Short sentences, one idea each. First what you need from them, then why.
- Describe things by what they do: "the model the product sends text to". Where an exact term is unavoidable, explain it in a few words.
- One question per item. Say where the answer can be found and give an example.
- Never ask for a password, an API key or any other secret to be typed in. The product reads secrets from environment variables: name the variable the owner must set.
- First read the ticket above for answers already given, and ask only for what is new.
