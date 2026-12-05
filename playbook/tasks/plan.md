# Task: plan the tickets

Read `docs/spec.md`, `docs/ux.md` and `docs/architecture.md`. If `docs/real-world.md` exists, read it too: it says what the real sites and services this product depends on are really like, as a tester saw them. Plan against that, not against what such places usually look like. The approved examples are:

{{examples}}

{{feedback}}

Cut the work into tickets following your principles. Write them as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"tickets":[{"id":"T1","title":"...","description":"...","dependsOn":[],"module":"...","examples":["E1"],"allowedPaths":["src/greeting/","tests/greeting/"],"sensitive":false,"hard":false,"discipline":"backend"}]}
```

Plan for work to happen side by side. {{agents}} agent(s) build at the same time, and a ticket can start only when everything in its `dependsOn` is finished, so the longest chain of tickets that depend on one another sets how long the whole build takes.

- **Agree the connection points first.** Where two parts of the system must talk to each other, make an early ticket (normally the first, together with the test tooling) that creates the shared definitions they connect through, as real code with no behaviour in it: the names, the shapes of the data passed, the function or message signatures, exactly as `docs/architecture.md` describes them. Later tickets then depend on that one ticket instead of on each other, and can be built at the same time.
- **Depend only on what is truly needed.** List a ticket in `dependsOn` only if this ticket cannot be built or tested without that ticket's finished behaviour. Needing only its shared definition is not a dependency on it.
- **Keep chains short and files apart.** Prefer several tickets that hang off the shared definitions over a long line of tickets each waiting for the one before. Two tickets that may change the same file cannot be built at the same time, so give tickets separate files and folders wherever the architecture allows.
- Do not buy width with waste: a slice must still be thin, working and testable on its own.

How to cut:

- **Every ticket is a thin, complete slice.** It cuts a narrow path through every part it needs and ends in something that can be run and checked on its own. Write its `description` as the behaviour it makes work, from the user's side, followed by what must be built.
- **Make the change easy, then make the easy change.** If the architecture needs groundwork before slices can land cleanly (shared definitions, test tooling), that groundwork is the first ticket.
- **A change that touches everything goes in three steps.** Renaming or reshaping something used across the whole product cannot land as one slice. Plan it as: add the new form beside the old; move the users over in batches, one ticket per area; remove the old form in a last ticket that depends on all the batches. Every step leaves the checks passing.

Rules:
- Ids are `T1`, `T2`, ... in build order. `dependsOn` lists ids that must be finished first.
- `examples`: the example ids this ticket makes pass. **Every example must belong to exactly one ticket.** A ticket with more than four examples is too big; split it.
- `allowedPaths`: the files or folders (folders end with `/`) the developer may change for this ticket, as narrow as the architecture allows. Include the unit-test location. Include the project manifest only in a ticket that genuinely needs it.
- The first ticket normally sets up the test tooling. If the acceptance tests will need shared support (helpers, fixtures, a stand-in for an outside service), that ticket builds it: list those exact folders, for example `acceptance/support/`. Do not list acceptance test files for examples in any ticket; the QA engineer writes those and developers cannot change them.
- `sensitive`: `true` if the ticket touches login, permissions, payments or personal data.
- If `docs/threat-model.md` exists, read it. Every protection it lists must be built by a ticket: say in that ticket's description which threat (by its id, for example TH2) it protects against and what exactly must be in place, and mark the ticket `sensitive`. A protection no ticket builds is a hole in the plan.
- Never list the architecture check script or anything under `.harness/` in `allowedPaths`: developers do not change the rules they are checked against.
- `hard`: `true` for the few tickets where a first attempt is most likely to go wrong: unusual logic, tricky timing or state, an unfamiliar outside service, or many cases that interact. Such a ticket is built twice, by two different models, and the better build is kept, which costs twice as much. Mark at most one ticket in five, and none if nothing stands out.
- `discipline`: who builds it. `backend` for data, business rules, APIs and integrations; `frontend` for anything a person sees or touches, following `docs/ux.md`; `devops` for build scripts, automated check pipelines, container definitions and environment configuration. A slice that needs two disciplines becomes two tickets, the second depending on the first.
- Include the DevOps tickets the architecture calls for (for example a reproducible build and a run command), but no deployment: nothing in the plan may publish, deploy or spend money.

Do not create any other file.

Done when every approved example belongs to exactly one ticket, every protection in the threat model is built by a ticket, no two tickets that can run side by side share a file, and each ticket could be handed to a developer who has seen none of the others.
