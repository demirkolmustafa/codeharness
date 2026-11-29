# Task: write the documentation

The product is finished and is in the current directory. Read `docs/brief.md`, `docs/spec.md`, `docs/ux.md`, `docs/architecture.md` and `docs/glossary.md`, then read the code and run the product to see what it really does.

Earlier feedback to take into account:

{{problem}}

Write these files. If one of them already exists, revise it instead of starting again.

1. **`README.md`** (project root): what the product is in two or three sentences, the quickest way to get it running, and links to the three guides.
2. **`docs/user-guide.md`** for end users: getting started, then one section per task they can do, with the exact steps and wording, and what to do when something goes wrong.
3. **`docs/admin-guide.md`** for administrators: requirements, installation, every configuration setting with meaning and default, managing users and access, backup and restore, updating, monitoring, troubleshooting. Leave out sections that do not apply.
4. **`docs/developer-guide.md`** for developers: setting up a development environment, running the product and each kind of check, how the code is organised and where things belong, the main design decisions with a pointer to the decision records in `docs/adr/`, and how to add a typical change.

5. **`AGENTS.md`** (project root), if it exists: bring it up to date with the finished code. It is a map for the next agent who works here, at most 25 lines: pointers to the documents above and to `docs/coding-standards.md`, where each kind of code lives, and rules of this project that no file reveals. Remove any line that is no longer true or that an agent could find by looking.

If a kind of reader does not exist for this product, do not write that guide; mark it as not applicable below.

Then write `{{outputFile}}` as JSON, exactly in this shape, with one entry for each of the three audiences:

```json
{"guides":[{"audience":"end_user","file":"docs/user-guide.md","applicable":true,"summary":"one sentence on what it covers"},{"audience":"administrator","file":"docs/admin-guide.md","applicable":false,"summary":"why there is nothing to administer"},{"audience":"developer","file":"docs/developer-guide.md","applicable":true,"summary":"..."}]}
```

Change only the documentation files named above.

Done when every step in every guide has been carried out by you on the real product and gave the result the guide says.
