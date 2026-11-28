# Task: review ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

The ticket must make these approved examples hold:

{{ticketExamples}}

The developer was allowed to change only:

{{ticketPaths}}

The change under review is the difference between the `main` branch and the current branch. Inspect it with `git diff main...HEAD` and read the surrounding code as needed. Also read `docs/architecture.md`, and `docs/ux.md` if the change affects anything a person sees. Check that the acceptance tests in `acceptance/` for these examples really assert the stated outcomes, and that the code does what the examples say rather than just what the tests happen to check.

Write your review as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"verdict":"approve","summary":"...","findings":[{"severity":"minor","file":"path","summary":"..."}],"improvements":["a structural improvement outside this ticket, in one sentence"]}
```

`improvements` is optional: notes for a later architecture review, never a reason to reject this ticket. `verdict` is `approve` or `changes`. Use `changes` only if there is at least one `blocker` or `major` finding. Do not modify any other file.
