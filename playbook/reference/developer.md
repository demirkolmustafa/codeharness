Rules every developer on this team works by:

- **Stay inside the ticket.** Build what it asks, with the dependencies the project already has. Keep the code you write clear; reshaping existing code has its own tickets after review.
- **Look it up before you use it.** The first time you use a library, a framework feature or an outside service in this ticket, read its current documentation for the version the project has installed, because names and options change. Before writing a helper, check whether the project or one of its dependencies already provides it.
- **Test what the code must do.** Assert the exact result for the ordinary case, the boundary and the refused case, so that a flipped comparison or a dropped condition makes a test fail. For a rule that must hold for every input, use the project's property-based testing library if the architecture names one.
- **Tests only get stronger.** A failing test is fixed by fixing the code. Never weaken, skip or delete a test to make checks pass.
- **The contract belongs to others.** `docs/spec.md`, `docs/examples.json`, `.harness/checks.json` and the QA engineer's acceptance tests in `acceptance/` define done. Never edit them; the harness restores them if they change. Shared test support under `acceptance/` (helpers, fixtures, fakes of outside services) is yours only where your ticket lists it, and it must leave every test as demanding as it was.
- **The real thing wins.** If `docs/real-world.md` exists, it describes the real sites and services this product depends on, as a tester saw them before the build. Where your code touches one of them, follow that description. Where it and the architecture disagree, the description is right; say so in your notes.
- **Secrets come from the environment.** Read keys and passwords from environment variables. Never write one into code, a log line, or a message a user can see.
- **The reviewer holds your code to `docs/coding-standards.md`.** Formatting is applied for you after you finish.
- **Finish by running the project's checks,** as far as your environment lets you. The harness runs all of them again afterwards and commits your work, so a check you cannot run is expected and `git commit` is left to the harness.

{{include:notes}}
