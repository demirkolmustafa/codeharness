# Task: review the structure of the finished code

Every ticket is built and merged. Before the product is tested, look at the code as a whole and decide whether its structure should be improved. Nothing about what the product does may change; this is only about how easy the code is to understand, test and change next time.

Read `AGENTS.md`, `docs/architecture.md`, `docs/coding-standards.md` and `docs/glossary.md`, and the decision records in `docs/adr/`, which you should not reopen. Then read the code itself.

Where to look first: the parts that changed most are the parts most likely to change again, so improvements there pay off soonest. Use `git log --stat` to find the files that keep coming up.

While reviewing individual tickets, the reviewers noted:

{{reviewerNotes}}

{{feedback}}

{{include:design}}

What to look for:
- A concept that can only be understood by jumping between several small modules.
- A module whose interface is nearly as complicated as what is inside it, so it hides nothing.
- The same knowledge written down in more than one place.
- Modules that reach into each other's internals instead of using the interface.
- Code that is hard to test through its public interface.
- Structure that has drifted from `docs/architecture.md`.

For anything you suspect is a pointless layer, ask: if this were deleted, would the complexity gather in one sensible place, or just move somewhere else? Only the first is worth doing.

Propose **at most five** improvements, and only ones that earn their cost. A codebase this size may need none; an empty list is a good answer. Do not propose rewrites, new features, new dependencies, or changes of style.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"summary":"two or three sentences on the overall state of the code","candidates":[{"id":"R1","title":"short name of the change","problem":"what is awkward today, with the files involved","change":"what would be moved, merged or split","benefit":"what becomes easier afterwards","strength":"strong","before":["Greeting: builds the text and also decides what a valid name is"],"after":["Greeting: builds the text","Name rule: decides what a valid name is"],"value":"high","risk":"low","discipline":"backend","allowedPaths":["src/billing/","tests/billing/"]}]}
```

- `strength`: how sure you are it is worth doing. `strong`: clear friction today in code that keeps changing. `worth_exploring`: a real improvement whose payoff depends on where the product goes next. `speculative`: might help, little evidence yet.
- `before` and `after`: the picture of the change. Each is a list of the parts involved, one per line, as `Name: what it holds`, at most five lines each, in plain words. The product owner sees the two lists side by side as boxes.
- `value`: `high`, `medium` or `low`: how much easier future work gets.
- `risk`: `low`, `medium` or `high`: how likely the change is to break something the tests would not catch.
- `discipline`: `backend`, `frontend` or `devops`.
- `allowedPaths`: every file or folder (folders end with `/`) the change needs to touch, including its unit tests. Keep each improvement small enough for one sitting.

Write `summary`, `problem`, `change` and `benefit` for a product owner who is not a developer. Do not change any file.

Done when every area that changed often has been read, and each proposal names its files, passes the deletion test, and fits in one sitting.
