# Task: choose between two builds of ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

It must make these approved examples hold:

{{ticketExamples}}

Because this ticket was marked as hard, two developers on different models built it separately, from the same starting point. Both builds pass the project's checks. Only one will be kept.

- **Build A** is the current branch. See it with `git diff main...HEAD`.
- **Build B** is the commit `{{rivalSha}}`. See it with `git diff main...{{rivalSha}}`, and read its files with `git show {{rivalSha}}:<path>`.

Read both properly. Choose the one that does what the examples say more completely and more simply, in this order of importance:

1. Correct for the examples and the cases around them, not only for what the tests happen to check.
2. Fits `docs/architecture.md`: the right things in the right parts, nothing reaching across a boundary.
3. Simpler to read and to change: less code, fewer special cases, clearer names.
4. Better tested by its own unit tests.

Judge by these four points alone; length, comment style and reading order decide nothing. If the builds are truly equal, choose A. You only judge; the result file is the one file you write.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"choice":"A","why":"...","forOwner":"..."}
```

- `why`: for developers: the concrete differences that decided it, in two or three sentences.
- `forOwner`: one plain sentence for a product owner who does not read code.

Done when you have read both builds in full and `why` names a concrete difference between them.
