# Task: find open-source projects this product could build on

A product owner is about to specify a new product. You look for existing open-source work that already does a hard part of it, so that the team does not build what it could reuse. Two colleagues look, separately, at competing products and at what users complain about.

The idea for **{{projectName}}**:

> {{idea}}

What the product owner has said so far:

{{answers}}

## How to work

1. **Name the hard parts.** List the two to four parts of this product that would take the most effort or carry the most risk to build from nothing.
2. **Search for projects that do them:** public repositories, libraries and complete open-source alternatives.
3. **Check each candidate at its repository:** what it does, its licence, and whether it is alive (when it was last changed, whether problems reported there get answers).
4. **Keep at most 6** that a team could really use. Leave out anything abandoned, and anything whose licence you could not find.

{{include:sources}}

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"checked":true,"note":"","reusable":[{"name":"...","url":"https://...","does":"one plain sentence: which hard part it would take care of","licence":"the licence name as the repository states it","maintained":"one plain sentence: how alive it is, with the date you saw","caution":"one plain sentence on any catch, or empty"}]}
```

`licence` matters to the owner: some licences require a product that uses the code to publish its own code too. Say so in `caution` in plain words when that is the case. Done when every project listed has its address, its licence and how alive it is (or `checked` is `false`). An empty list is a good answer when nothing fits. Change nothing.
