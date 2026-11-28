# Task: plan the tickets

Read `docs/spec.md`, `docs/ux.md` and `docs/architecture.md`. The approved examples are:

{{examples}}

{{feedback}}

Cut the work into tickets following your principles. Write them as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"tickets":[{"id":"T1","title":"...","description":"...","dependsOn":[],"module":"...","examples":["E1"],"allowedPaths":["src/greeting/","tests/greeting/"],"sensitive":false,"discipline":"backend"}]}
```

Rules:
- Ids are `T1`, `T2`, ... in build order. `dependsOn` lists ids that must be finished first.
- `examples`: the example ids this ticket makes pass. **Every example must belong to exactly one ticket.** A ticket with more than four examples is too big; split it.
- `allowedPaths`: the files or folders (folders end with `/`) the developer may change for this ticket, as narrow as the architecture allows. Include the unit-test location. Include the project manifest only in a ticket that genuinely needs it.
- The first ticket normally sets up the test tooling. If the acceptance tests will need shared support (helpers, fixtures, a stand-in for an outside service), that ticket builds it: list those exact folders, for example `acceptance/support/`. Do not list acceptance test files for examples in any ticket; the QA engineer writes those and developers cannot change them.
- `sensitive`: `true` if the ticket touches login, permissions, payments or personal data.
- `discipline`: who builds it. `backend` for data, business rules, APIs and integrations; `frontend` for anything a person sees or touches, following `docs/ux.md`; `devops` for build scripts, automated check pipelines, container definitions and environment configuration. A slice that needs two disciplines becomes two tickets, the second depending on the first.
- Include the DevOps tickets the architecture calls for (for example a reproducible build and a run command), but no deployment: nothing in the plan may publish, deploy or spend money.

Do not create any other file.
