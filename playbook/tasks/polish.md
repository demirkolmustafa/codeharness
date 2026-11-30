# Task: apply the product owner's decisions ({{ticketId}})

While the team was building, the product owner decided the things below. Parts of the product were built before those decisions existed and still carry placeholders. Put the owner's decisions in wherever they belong.

{{ticketDescription}}

You may change only these paths:

{{ticketPaths}}

## How to work

1. Read `AGENTS.md` if it exists, then `docs/ux.md` and `docs/architecture.md`.
2. For each decision, find every place the product shows or uses the placeholder: search for the working name, the default colours, the stand-in text.
3. Replace it with what the owner decided, exactly as they wrote it. Keep one source for each: a name or colour is defined in one place and used from there.
4. Change nothing about what the product does. The acceptance tests are the QA engineer's and stay as they are; if one fails because it checked a placeholder word for word, report it as described below instead of touching it.
5. Run the commands in `.harness/checks.json`.

Done when no placeholder for a decided item is left where a user could see it, and the checks you can run pass.

{{include:escalation}}
