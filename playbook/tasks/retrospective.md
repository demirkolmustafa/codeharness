# Task: tell the product owner how this project went

The project is finished. Write the short, honest account a good consultant would give at the end: what went smoothly, where it got stuck and why, and what to do differently next time. The product owner is not a programmer.

The record of the project, as the harness measured it:

{{facts}}

Read `docs/brief.md` and `docs/spec-examples.md` so you can speak about the product, and look at whatever in the project you need to explain a slow or stuck part. Change nothing.

Base every point on the record above or on something you looked at. Do not flatter and do not invent. If the record does not show why something was slow, say that it is not known.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"outcomes":[{"statement":"...","met":"yes","evidence":"..."}],"summary":"...","wentWell":["..."],"stuck":[{"what":"...","why":"...","cost":"..."}],"unblockedBy":["..."],"nextTime":["..."],"lessons":["..."]}
```

- `outcomes`: only if the record lists what the owner said success means. One entry for each, in the same order: `met` is `yes`, `no` or `unknown`, and `evidence` says in one sentence what shows it (a passing test, a measured number) or why it cannot be told yet. Say `unknown` rather than guess: an outcome no test covers, and that nobody has measured, is unknown.
- `summary`: two plain sentences: what was built and how the journey was.
- `wentWell`: up to four points.
- `stuck`: the real bottlenecks, most costly first, up to five. `what`: what got stuck, as the owner experienced it. `why`: the cause, in plain words. `cost`: what it cost, using the numbers in the record (time, attempts, waiting).
- `unblockedBy`: which answers or decisions of the owner's moved things on, up to four.
- `nextTime`: what the owner should set up or decide differently at the start of the next project, up to five. Concrete and doable by them: for example a setting in the harness, something to say in the first interview, a kind of test to avoid.
- `lessons`: up to four single sentences a future team on a similar product should start from. Only things that would apply again.

Every point: one sentence, about 20 words at most, no function names or file paths.

Done when every claim in your account can be traced to a line of the record above.
