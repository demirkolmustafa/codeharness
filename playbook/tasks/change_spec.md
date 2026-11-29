# Task: write a request into the approved specification

The product is finished. The product owner asks for this:

{{request}}

{{answers}}

{{feedback}}

Read `docs/brief.md`, `docs/spec.md` and `docs/glossary.md`. The examples below are the contract the product was built to; every one of them has a passing test today. This is the full current list, exactly as stored (the file itself has been cleared so that you write it afresh):

```json
{{current}}
```

## What to change

{{guidance}}

In every case:

- Change as little as the request needs. An example the request does not touch keeps its id and its exact wording, so its test keeps standing.
- A new example takes the next free id. Ids are never reused or renumbered.
- Write new and changed examples like the existing ones: realistic values, one action, one checkable outcome, in the product's own words.
- Remove an example only when the request says the product should stop doing that.

## What to write

1. Update `docs/spec.md`: the stories or requirements the request touches, and one line in a "Change log" section at the end saying what changed and why.
2. Rewrite `{{outputFile}}` with the **full** list of examples, in the JSON shape it already has (keep `outcomes` as they are unless the request changes what success means).

Done when a person reading only the new and changed examples could tell exactly what the product will do differently, and every other example reads as before. Change only `docs/spec.md`, `{{outputFile}}` and, if a new term is needed, `docs/glossary.md`.
