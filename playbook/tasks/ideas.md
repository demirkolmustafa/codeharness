# Task: suggest further ideas for the product

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md` and `docs/glossary.md`, and `docs/market.md` if it exists. That file shows what similar products do and how the owner already sorted their features: suggest again only what they put off for later and what would answer a complaint listed there; leave out what they refused.

The specification covers what the product owner asked for. Now think about what would make this product noticeably more useful to the users named in the brief, beyond what was asked. The product owner will sort each suggestion into "build now", "later version" or "not wanted", so give them real choices.

A good suggestion:
- serves the goal in the brief, or a need its users plainly have, and says which;
- is concrete enough to picture: a thing the user can do or see;
- stands on its own, so that taking it does not require taking another;
- is honest about its size;
- is new: outside the specification, and not something the brief or the interview ruled out.

Between three and eight suggestions; fewer good ones are better than more weak ones. If the product is complete as specified, return an empty list.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"ideas":[{"id":"I1","title":"a few words","description":"what it is and what the user would do or see, in one or two sentences","benefit":"who gains what, and how it serves the goal","effort":"small"}]}
```

`effort` is `small` (about one ticket), `medium` (a few tickets) or `large` (changes the shape of the project). Order them with the most valuable for the least effort first.

Done when every suggestion meets all five points above. Write only the result file.
