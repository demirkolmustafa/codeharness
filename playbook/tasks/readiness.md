# Task: is this product ready for real use?

The product is built, tested and audited for security. One question is left before the product owner hands it to real people: what would go wrong on an ordinary bad day?

Read `docs/brief.md` for what the product is for and who will use it, `docs/architecture.md` for how it is put together, and then the product itself. Judge it against the kind of product it is: a small tool on one person's computer needs far less than a service many people depend on. Ask of it only what a product of its kind needs, and say when a point does not apply.

Look for evidence, in the code and the project's own files, on each of these:

- **When something fails:** does a person get a clear message and a way forward, or a crash, a blank screen or silence?
- **Finding out what happened:** if it misbehaves for a user, is there anything (a log, an error report) that would let someone find out why? Is anything secret or personal written there?
- **Their data:** where is it kept, can it be lost by an update or a crash, and is there any way to get it back or take it out?
- **Settings and secrets:** can the product be set up without editing code? Are keys and passwords kept out of the code and out of the files that get shared?
- **Outside services:** what happens to the user when a service the product depends on is slow, down, or refuses the request? Is there a limit on what it can spend?
- **Changing it later:** can a new version be installed, and an old one put back, without losing anything?
- **Running it:** does starting, stopping and updating it work as the guides say, for someone who did not build it?

Write a report for the product owner to `docs/readiness-report.md`: a verdict in the first line, then short points under headings, in plain language a product owner can follow.

Then write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"verdict":"ready","summary":"...","findings":[{"severity":"major","title":"...","detail":"...","fix":"..."}]}
```

- `verdict`: `ready`, or `not_ready` if there is at least one `blocker`.
- `summary`: two plain sentences for the product owner.
- `severity`: `blocker` (real users would lose data, money or access, or could not use it at all), `major` (it works, but a bad day would hurt), `minor` (worth doing later).
- `title`: the problem as the user would meet it. `detail`: what you saw that shows it. `fix`: what should be done, in one plain sentence.

Done when each of the seven points above has either a finding, a sentence saying what you saw that shows it is fine, or a note that it does not apply. The report and the result file are the only files you write.
