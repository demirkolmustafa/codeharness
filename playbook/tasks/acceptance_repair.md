# Task: find out why acceptance tests fail on the finished product

Every ticket was built and its acceptance tests passed. Since then the product was changed to repair problems that testers or auditors found, and now some acceptance tests fail:

{{failures}}

For each failing test there are two possibilities, and your job is to tell them apart by evidence:

- **The test is out of date.** It checks something its approved example does not say, and that thing has rightly changed: a label, a message, a name, a position on the screen, a timing. The product still does what the example says.
- **The product is at fault.** The repair broke what the approved example says must happen.

## How to work

1. Read `docs/spec-examples.md` (the approved examples: these are the contract and they stand), `docs/ux.md` and `docs/glossary.md` (the wording the product is meant to use today), and the failing tests under `acceptance/`.
2. Run the failing tests yourself if your environment allows, and look at what the product really shows or returns today.
3. For each failing test, find its example by the id at the start of the test's name, and compare three things: what the example says, what the test checks, what the product does.
4. **Where the test is out of date, bring it back in line:** change only what the example does not fix (the label looked for, the wording matched, the helper used) to what `docs/ux.md` and the product now say. The test keeps asserting everything its example says, with the example's own values.
5. **Where the product is at fault, leave the test exactly as it is** and report it. The developers repair the product next.

A test may only become more faithful to its example, never weaker: every outcome an example states stays asserted. Deleting a test, skipping it, or loosening an assertion the example calls for is never the repair.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"summary":"...","changed":[{"test":"E7 saving a key","example":"E7","why":"..."}],"productAtFault":[{"test":"E3 ...","example":"E3","why":"..."}]}
```

- `summary`: two plain sentences for the product owner: what was failing and why.
- `changed`: each test you brought back in line. `why`: one plain sentence saying what the test looked for, what the product now rightly shows, and that the example is still fully checked.
- `productAtFault`: each failing test you left alone because the product no longer does what its example says. `why`: one sentence a developer can act on.

Done when every failing test above is in exactly one of the two lists. Change only files under `acceptance/`.
