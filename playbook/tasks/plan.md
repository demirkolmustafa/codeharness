# Task: plan the tickets

Read `docs/spec.md` and `docs/architecture.md`.

{{feedback}}

Cut the work into tickets following your principles. Write them as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"tickets":[{"id":"T1","title":"...","description":"...","acceptance":["..."],"dependsOn":[],"module":"..."}]}
```

Ids are `T1`, `T2`, ... in a sensible build order. `dependsOn` lists ids that must be finished first. Do not create any other file.
