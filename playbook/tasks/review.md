# Task: review ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

Acceptance criteria:
{{ticketAcceptance}}

The change under review is the difference between the `main` branch and the current branch. Inspect it with `git diff main...HEAD` and read the surrounding code as needed. Also read `docs/architecture.md`.

Write your review as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"verdict":"approve","summary":"...","findings":[{"severity":"minor","file":"path","summary":"..."}]}
```

`verdict` is `approve` or `changes`. Use `changes` only if there is at least one `blocker` or `major` finding. Do not modify any other file.
