# Task: design the architecture

Read `docs/brief.md`, `docs/spec.md` and `docs/glossary.md`.

{{feedback}}

Produce:

1. `docs/architecture.md` containing:
   - **Stack**: language, framework, storage, hosting target. For each: why it fits this specification, and the alternative you rejected.
   - **Modules**: a table of modules with their public interface and single responsibility, and a short description of how they depend on each other.
   - **Data model**: the main entities and their relationships.
   - **Security design**: what needs protecting, the likely threats, and how the design addresses each.
   - **Testing strategy**: what is tested at which level and with which tool.
   - **Folder layout**.
2. One ADR per significant decision in `docs/adr/NNNN-short-title.md` (decision, why, alternatives, consequences).
3. `.harness/checks.json`: the shell commands the harness will run after every ticket to verify the project. Shape:

```json
{"install":"...","test":"...","lint":"...","typecheck":"..."}
```

Only `test` is required; omit keys that do not apply. Commands run from the project root and must exit non-zero on failure.

You may also create the minimal project manifest the checks need (for example `package.json` or `pyproject.toml`). Do not write application code.
