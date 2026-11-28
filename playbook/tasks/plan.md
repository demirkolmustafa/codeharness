# Task: plan the tickets

Read `docs/spec.md` and `docs/architecture.md`. The approved examples are:

{{examples}}

{{feedback}}

Cut the work into tickets following your principles. Write them as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"tickets":[{"id":"T1","title":"...","description":"...","dependsOn":[],"module":"...","examples":["E1"],"allowedPaths":["src/greeting/","tests/greeting/"],"sensitive":false}]}
```

Rules:
- Ids are `T1`, `T2`, ... in build order. `dependsOn` lists ids that must be finished first.
- `examples`: the example ids this ticket makes pass. **Every example must belong to exactly one ticket.** A ticket with more than four examples is too big; split it.
- `allowedPaths`: the files or folders (folders end with `/`) the developer may change for this ticket, as narrow as the architecture allows. Include the unit-test location. Include the project manifest only in a ticket that genuinely needs it.
- `sensitive`: `true` if the ticket touches login, permissions, payments or personal data.

Do not create any other file.
