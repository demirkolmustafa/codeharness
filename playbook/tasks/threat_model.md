# Task: think like an attacker before anything is built

The architecture is decided and nothing is built yet. This is the cheapest moment to find out how the product could be attacked or misused, because a protection designed in now costs a ticket, and one added after the security audit costs rework.

Read `docs/brief.md`, `docs/spec.md`, `docs/ux.md`, `docs/architecture.md` and the decision records under `docs/adr/`.

Work through it in this order:

1. **What must be protected.** The things of value this product holds or can reach: people's personal data, their accounts, the owner's money (for example a paid service the product calls), secrets such as keys, and the product's own good name.
2. **Who might attack or misuse it, and from where.** Be realistic for this product: a stranger on the internet, a signed-in user trying to see another user's data, a web page the user happens to visit, content the product reads and passes to a model, a careless or curious person on the same computer.
3. **How.** For every place where data crosses from something less trusted to something more trusted (a form, an upload, a link, a message from a page, a reply from an outside service, text sent to an AI model), ask what happens if that data is hostile. Cover at least: pretending to be someone else, changing data on the way, reading what should be private, making the product spend the owner's money, making it stop working for others, and getting more access than intended.
4. **What stops it.** For each real threat, the protection the product must have, stated so that a developer can build it and a tester can check it.

Leave out threats that do not apply to this product, and say nothing vague: "validate input" is not a protection; "reject a name longer than 200 characters before it is used" is.

Write the threat model for the product owner and the team to `docs/threat-model.md`, in plain language with short sections. Change no other file.

Then write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"assets":["..."],"threats":[{"id":"TH1","title":"...","who":"...","how":"...","harm":"...","severity":"high","protection":"..."}]}
```

- `assets`: what must be protected, each in a few plain words.
- `threats`: at most 12, most serious first. `title`: the threat in a few plain words. `who`: who would do it. `how`: how, in one sentence. `harm`: what the user or owner would lose, in one sentence. `severity`: `critical`, `high`, `medium` or `low`, judged for this product. `protection`: the one concrete thing the product must do.

Done when every way into the product (each input, each screen, each outside connection) has been considered, and every threat listed has a protection concrete enough for a developer to build.
