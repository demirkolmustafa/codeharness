# Task: plan the tickets for one request

The product is finished. The product owner asked for this, and the specification has been updated for it:

{{request}}

The examples this request adds or changes. Your tickets must make exactly these hold:

{{examples}}

The tickets already built, which stay as they are:

{{existing}}

{{feedback}}

Read `AGENTS.md` if it exists, `docs/spec.md`, `docs/ux.md` and `docs/architecture.md`, and look at the code the request touches. If `docs/real-world.md` exists, read it too: it says what the real sites and services this product depends on are really like, as a tester saw them. Plan against that, not against what such places usually look like.

Cut the request into as few tickets as it honestly needs: usually one for a small request. Write them as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"tickets":[{"id":"{{nextId}}","title":"...","description":"...","dependsOn":[],"module":"...","examples":["E26"],"allowedPaths":["src/greeting/","tests/greeting/"],"sensitive":false,"hard":false,"discipline":"backend"}]}
```

- **Ids** continue from `{{nextId}}`. An id already in use above is refused.
- **Every example listed above belongs to exactly one of your tickets,** and your tickets list no other examples.
- `description`: the behaviour the ticket makes work, from the user's side, then what must be built. For a fault, start with how the fault shows itself today, so the developer can make it happen before repairing it.
- `dependsOn`: your own tickets that must be finished first. Tickets already built need no mention.
- `allowedPaths`: the files or folders (folders end with `/`) the developer may change, as narrow as the architecture allows, including the unit-test location. Leave out acceptance test files (the QA engineer owns them), the architecture check script and anything under `.harness/`.
- `sensitive`: `true` if the ticket touches login, permissions, payments or personal data.
- `hard`: `true` only for a ticket where a first attempt is most likely to go wrong; it is then built twice, at twice the cost.
- `discipline`: `backend`, `frontend` or `devops`. A slice that needs two disciplines becomes two tickets, the second depending on the first.
- Nothing in the plan may publish, deploy or spend money.

Done when every example above is in one ticket, and each ticket could be handed to a developer who has seen none of the others. Write only the result file.
