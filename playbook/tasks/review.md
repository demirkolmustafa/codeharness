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
{"verdict":"approve","summary":"...","forOwner":{"adds":["..."],"checked":["..."],"toKnow":["..."]},"findings":[{"severity":"minor","file":"path","summary":"..."}],"improvements":["a structural improvement outside this ticket, in one sentence"]}
```

`improvements` is optional: notes for a later architecture review, never a reason to reject this ticket. `verdict` is `approve` or `changes`. Use `changes` only if there is at least one `blocker` or `major` finding. Do not modify any other file.

`summary` is the technical record for developers: at most three sentences.

`forOwner` is what the product owner reads before approving. They have a vision for the product and do not read code. Each list holds one to four points; each point is one sentence of at most 20 words, and says one thing.

- `adds`: what the product can do now that it could not do before, as a user or the owner would notice it. Start with the person or the product: "Slop posts are now marked in the feed", not "checkPost sends one request".
- `checked`: what you yourself confirmed, as a plain statement of the outcome: "A wrong key is reported clearly to the user", not the names of tests. Each point is shown after the words "Confirmed by the reviewer:".
- `toKnow`: anything that affects their money, their users' data, or a promise the product makes; any limit they might not expect; anything left for later. Leave the list empty if there is nothing.

In `forOwner`, never write function names, file paths, variable names, addresses, or words such as endpoint, module, payload or type check. Say what the thing does instead. Give prices and limits as plain numbers with their unit.
