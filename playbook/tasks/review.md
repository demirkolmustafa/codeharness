# Task: review ticket {{ticketId}} against its specification

**{{ticketTitle}}**

{{ticketDescription}}

The ticket must make these approved examples hold:

{{ticketExamples}}

The developer was allowed to change only:

{{ticketPaths}}

Your question: **does this change do what was asked, all of it, and only it?** {{standardsNote}}

The change is the difference between the `main` branch and the current branch: `git diff main...HEAD`. Read `AGENTS.md` if it exists, `docs/architecture.md`, and `docs/ux.md` if the change affects anything a person sees. Read the surrounding code as needed.

Look for three things, and tie each finding to the example or ticket sentence it concerns:

1. **Missing or partial**: something an example or the ticket asks for that the change does not fully do.
2. **Not asked for**: behaviour in the change that no example and no ticket sentence calls for.
3. **Done but wrong**: something that looks implemented, where the code would give a different result from the example. Check that each acceptance test in `acceptance/` really asserts its example's stated outcome, and that the code does what the example says, beyond what the tests happen to check.

Also report anything that fails silently (a swallowed error, a default that hides a problem, a test that cannot fail) and any obvious security problem.

Write your review as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"verdict":"approve","summary":"...","forOwner":{"adds":["..."],"checked":["..."],"toKnow":["..."]},"findings":[{"severity":"minor","file":"path","summary":"..."}],"improvements":["a structural improvement outside this ticket, in one sentence"]}
```

- `verdict`: `approve` or `changes`. Use `changes` exactly when at least one finding is a `blocker` or `major`.
- `severity`: `blocker` for wrong behaviour, a security hole, or missing tests for the ticket's behaviour. `major` for something likely to cause a bug. `minor` for the rest.
- `summary`: the technical record for developers, at most three sentences.
- `improvements`: optional notes for the later review of the code's structure. They never hold this ticket back.

`forOwner` is what the product owner reads before approving. They have a vision for the product and do not read code. Each list holds one to four points; each point is one sentence of at most 20 words, and says one thing.

- `adds`: what the product can do now that it could not do before, as a user or the owner would notice it. Start with the person or the product: "Slop posts are now marked in the feed".
- `checked`: what you yourself confirmed, as a plain statement of the outcome: "A wrong key is reported clearly to the user". Each point is shown after the words "Confirmed by the reviewer:".
- `toKnow`: anything that affects their money, their users' data, or a promise the product makes; any limit they might not expect; anything left for later. Leave the list empty if there is nothing.

In `forOwner`, say what a thing does in the product's own words, and give prices and limits as plain numbers with their unit. Names from the code (functions, files, variables) and words such as endpoint, module, payload or type check belong in `summary` and `findings` only.

Done when every example of the ticket has been traced through the code and its test. Change no file other than your review.
