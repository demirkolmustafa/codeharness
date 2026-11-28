# Task: design the architecture

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/ux.md` and `docs/glossary.md`. The architecture must be able to deliver the flows and access rules in `docs/ux.md`.

{{feedback}}

Produce:

1. `docs/architecture.md` containing:
   - **Stack**: language, framework, storage, hosting target. For each: why it fits this specification, and the alternative you rejected.
   - **Modules**: a table of modules with their public interface and single responsibility, and a short description of how they depend on each other.
   - **Data model**: the main entities and their relationships.
   - **Security design**: what needs protecting, the likely threats, and how the design addresses each.
   - **Testing strategy**: what is tested at which level and with which tool.
   - **Folder layout**, showing where backend, frontend and build or environment files live, so tickets can be given to the right developer.
   - **How to run it locally**: the exact commands to install, start and stop the product on one computer, with test data. Testers rely on this.
2. One ADR per significant decision in `docs/adr/NNNN-short-title.md` (decision, why, alternatives, consequences).
3. `.harness/checks.json`: the shell commands the harness will run after every ticket to verify the project. Shape:

```json
{"install":"...","test":"...","acceptance":"...","lint":"...","typecheck":"..."}
```

`test` (unit tests) and `acceptance` (runs the tests in the `acceptance/` folder, which the tester will fill per ticket) are required; omit other keys that do not apply. Commands run from the project root and must exit non-zero on failure. They run on a fresh copy of the committed files with nothing installed, so if the project needs anything installed before it can be tested, `install` is required and must do all of it. Make the test and acceptance commands print one line per test with its name and whether it passed.

Create the project manifest (for example `package.json` or `pyproject.toml`) and list in it **every dependency the design needs**. Later, any change to that file stops the work and goes to the product owner, so be complete now and keep the list short. Do not write application code. Do not change `docs/spec.md` or `docs/examples.json`.
