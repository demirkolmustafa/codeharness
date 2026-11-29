# Task: design the architecture

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/ux.md` and `docs/glossary.md`, `docs/market.md` if it exists (its section on open-source projects lists work the team could build on, with licences), and `docs/research.md` if it exists: it holds facts looked up for this design, with their sources. Where it says a fact was not checked, treat that fact as a guess. The architecture must be able to deliver the flows and access rules in `docs/ux.md`.

{{feedback}}

{{designs}}

Produce:

1. `docs/architecture.md` containing:
   - **Stack**: language, framework, storage, hosting target. For each: why it fits this specification, and the alternative you rejected.
   - **Modules**: a table of modules. For each: its one responsibility; its interface (the entry points, and what a caller must know: preconditions, ordering, how it fails); what it hides; and what it needs handed in, with what stands in for that in tests. Then a short description of which module uses which. Apply the deletion test to every module in the table before you keep it.
   - **Data model**: the main entities and their relationships.
   - **Security design**: what needs protecting, the likely threats, and how the design addresses each.
   - **Testing strategy**: what is tested at which level and with which tool.
   - **Folder layout**, showing where backend, frontend and build or environment files live, so tickets can be given to the right developer.
   - **How to run it locally**: the exact commands to install, start and stop the product on one computer, with test data. Testers rely on this.
2. One ADR per significant decision in `docs/adr/NNNN-short-title.md` (decision, why, alternatives, consequences).
3. `.harness/checks.json`: the shell commands the harness will run after every ticket to verify the project. Shape:
   Turn the rules of your design into a check. Where the architecture says which part may use which ("screens never read stored data directly", "only one part may use the network"), write a small script in the project that reads the code and fails, naming the file and the rule, when a rule is broken. Add it to that file as the `architecture` command, and list each rule it enforces in `docs/architecture.md` under a heading "Rules the code is checked against". It runs on every ticket, so the structure cannot quietly decay. Keep it simple and fast; leave it out only if the design has no such rule.
   If the product has rules that must hold for every possible input (a total is never negative, a name is never stored untrimmed, sorting never loses an item), choose a property-based testing library for the language (for example fast-check for JavaScript and TypeScript, or Hypothesis for Python), record the choice, and say in `docs/architecture.md` where such tests live.
   If the product has anything a person looks at (a web page, an app screen, a browser extension panel), also add a `screenshots` command to that file. It must start the product by itself with made-up example data, save a picture of each main screen as `.harness/tmp/screens/01-name.png`, `02-name.png` and so on (at most 8, PNG), and then stop. It must need no account, key or network service. The harness runs it when a frontend ticket passes and shows the pictures to the product owner, who approves what they can see. Leave it out for a product with no screen.

```json
{"install":"...","test":"...","acceptance":"...","lint":"...","typecheck":"..."}
```

`test` (unit tests) and `acceptance` (runs the tests in the `acceptance/` folder, which the tester will fill per ticket) are required; omit other keys that do not apply. Commands run from the project root and must exit non-zero on failure. They run on a fresh copy of the committed files with nothing installed, so if the project needs anything installed before it can be tested, `install` is required and must do all of it. Make the test and acceptance commands print one line per test with its name and whether it passed.

4. `docs/coding-standards.md`: the few rules of style for this project that need judgement, at most fifteen, each one line with a one-line reason: how errors are reported, how things are named, where a kind of code lives, what a comment is for. The reviewer enforces this file on every ticket. Leave out whatever a tool can check: put that in the `lint` command or the architecture check instead.
5. A `format` command in `.harness/checks.json`, if the language has a standard formatter (for example `npx prettier --write --ignore-unknown` or `ruff format`). The harness adds the changed files to the end of the command and runs it after each developer finishes, so all code looks the same without anyone spending attention on it. It must rewrite the files it is given and exit zero. Add the formatter to the project manifest.
6. `AGENTS.md` at the project root: the map every later agent reads first. At most 25 lines. It holds pointers and unwritten rules only: one line each naming `docs/architecture.md`, `docs/coding-standards.md`, `docs/glossary.md`, `docs/spec-examples.md` and `docs/adr/` with when to read it; where each kind of code lives; and any rule of this project that no file or command would reveal. Leave out everything an agent can find by looking, such as the commands in the manifest.

Create the project manifest (for example `package.json` or `pyproject.toml`) and list in it **every dependency the design needs**. Later, any change to that file stops the work and goes to the product owner, so be complete now and keep the list short. Do not write application code. Do not change `docs/spec.md` or `docs/examples.json`.

Done when all six items exist, every example in `docs/spec-examples.md` can be traced to the module that will satisfy it, every dependency the design needs is in the manifest, and the `test` and `acceptance` commands run from a fresh copy.
