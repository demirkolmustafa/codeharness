# Task: offer the product owner choices for one decision

While the team builds, the product owner is working through a list of things only they can decide. For this one they asked for suggestions:

**{{title}}**

{{ask}}

{{known}}

Read `docs/brief.md`, `docs/ux.md` and, if it exists, `docs/market.md`, so that what you offer fits this product, its users and what sets it apart from the similar products.

Offer choices that really differ from one another: the owner should recognise a direction, not pick between near-copies. What to offer depends on the kind, which is `{{kind}}`:

- `name`: five names. For each, `value` is the name and `note` says in a few words what it suggests. Names that are easy to say and spell; none that is an existing product you know of.
- `look`, colours: three colour sets. For each, `value` is a short name for the set ("Calm blue"), `swatches` is four colours as hex codes in this order: background, text, main accent, second accent. Text on background must be easy to read. `note` says the feeling it gives.
- `look`, logo or icon: three simple drawings. For each, `value` is a short name, `svg` is a complete, small SVG drawing (`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">…</svg>`, shapes and letters only, at most 1500 characters, no images, scripts or links), and `note` says the idea behind it.
- `words`: three drafts of the text. `value` is the full text; `note` says the tone.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"suggestions":[{"value":"...","note":"...","swatches":["#ffffff","#111111","#2b59c3","#f2a900"],"svg":"<svg ...>...</svg>"}]}
```

`swatches` and `svg` only where the kind calls for them. Done when each suggestion could be accepted as it stands. Change nothing.
