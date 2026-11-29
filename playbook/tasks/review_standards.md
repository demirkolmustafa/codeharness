# Task: review how ticket {{ticketId}} is written

**{{ticketTitle}}**

Another reviewer is checking, separately, whether this change does what the specification asks. Your question is the other one: **is the code written the way this project writes code?** Leave "does it do the right thing" to them.

The change is the difference between the `main` branch and the current branch: `git diff main...HEAD`. Read the surrounding code as needed.

## 1. Gather the project's standards

Read `AGENTS.md` if it exists, then `docs/coding-standards.md` and `docs/architecture.md` (the modules, their interfaces, and "Rules the code is checked against"). These are the documented standards. They win over everything below.

Skip anything a tool already enforces: formatting, and whatever the `lint`, `typecheck` and `architecture` commands in `.harness/checks.json` check.

## 2. Check the change against them

{{include:design}}

{{include:tests}}

On top of the documented standards, look for these known signs of code that will be hard to change. Each is a judgement call, and a documented project standard that allows one overrules it:

- **Mysterious name**: a function, variable or type whose name does not say what it does or holds. Fix: rename it.
- **Duplicated code**: the same logic appears in more than one place in the change. Fix: extract it once.
- **Feature envy**: a function that uses another module's data more than its own. Fix: move it to that data.
- **Data clumps**: the same few values keep travelling together. Fix: give them one type.
- **Primitive obsession**: a bare string or number standing in for a concept of the product. Fix: give the concept its own small type.
- **Repeated switches**: the same branching on the same kind appears in several places. Fix: one shared map or one type per kind.
- **Shotgun surgery**: one logical change needed scattered edits across many files. Fix: gather what changes together.
- **Divergent change**: one module was edited for several unrelated reasons. Fix: split it by reason.
- **Speculative generality**: options, parameters or layers for needs the ticket does not have. Fix: remove them.
- **Message chains**: long `a.b().c().d()` walks the caller should not depend on. Fix: one method on the first object.
- **Middle man**: a module that only passes calls on. Fix: call the real target.
- **Refused bequest**: a subtype that ignores most of what it inherits. Fix: compose instead.

## 3. Report

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"summary":"...","findings":[{"kind":"standard","severity":"major","file":"path","rule":"docs/coding-standards.md: errors carry the id of the thing that failed","summary":"what is wrong and what to do instead"},{"kind":"smell","severity":"minor","file":"path","rule":"Duplicated code","summary":"..."}]}
```

- `kind`: `standard` for a breach of something the project documents; cite the file and the rule in `rule`. `smell` for anything from the list above; name it in `rule`.
- `severity`: `major` only for a `standard` breach that will cause a bug, break a module's interface, or leave the ticket's behaviour untested through its interface. Everything else, and every `smell`, is `minor`: it is recorded for the later review of the code's structure and does not hold the ticket back.
- `summary` at the top: at most two sentences for developers.

Done when every changed file has been read against every documented standard and the list above, and each finding points at a place in the code. An empty `findings` list is a good answer for clean code. Change no file other than your report.
