# Task: list what the product owner can decide or prepare while the team builds

The plan is approved and the team is about to build for a while. The product owner would otherwise only wait. There are things only they can decide or prepare, and if nobody asks now, those turn up later as a blocker or stay in the product as a bland placeholder. Make their list.

Read `docs/brief.md`, `docs/spec.md`, `docs/ux.md`, `docs/architecture.md` and, if it exists, `docs/market.md`. Then go through four kinds of thing and list what **this** product really needs:

- `name`: what the product is called and its one-line description. Include it unless the owner has already fixed a name they are happy with.
- `look`: colours, a logo or icon, the general feel. Only for a product a person looks at. List colours and logo as separate items.
- `words`: text people will read that deserves the owner's own voice: a welcome message, the wording of a key message, a short description for a store or web page. One item per text, at most three.
- `prepare`: things only the owner can do outside the harness: open an account, register a web address, gather sample data, sign in to a site with a test account. Read the architecture for every outside service and say exactly what is needed.

{{keys}}

For each item, think about what a developer will do if the owner never answers, and say so: that is the placeholder.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"items":[{"kind":"name","title":"...","ask":"...","why":"...","placeholder":"...","where":"...","suggestible":true}]}
```

- `title`: three to six words, like a heading ("A name for the product").
- `ask`: what you need from the owner, in one plain sentence.
- `why`: where it shows up in the product, or what stops without it, in one sentence.
- `placeholder`: what the team uses until the owner decides, in one sentence ("The working name 'Greeter'").
- `where`: only for `prepare`: where to get it and what to bring back, as short numbered steps in one string. A password must never be typed into the harness: tell the owner to answer only "done".
- `suggestible`: `true` if an agent could offer the owner choices (names, colour sets, simple logo drawings, drafts of a text). `false` for `prepare` items.

At most 8 items, the ones with the most effect on the product first. Leave out anything the documents already settle. An empty list is right for a product with nothing to name, show or prepare.

Write for a product owner who is not technical. Done when every outside service in the architecture is either covered by a `prepare` item or needs nothing from the owner. Change nothing.
