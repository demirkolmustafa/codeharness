# Task: find the products most like this one, and what they can do

A product owner is about to specify a new product. Before the specification is written, they want to see what already exists, so that their choices are informed. You look at similar products. Two colleagues look, separately, at open-source projects and at what users complain about.

The idea for **{{projectName}}**:

> {{idea}}

What the product owner has said so far:

{{answers}}

## How to work

1. **Find the closest products.** Start from the products the owner named, if any. Then search for others that do the same job for the same kind of user: direct competitors first, then the nearest alternatives people use instead. Keep the 3 to 5 closest: a few understood properly are worth more than many skimmed.
2. **Study each one,** on its own website and documentation: who it is for, its main features, and how it charges.
3. **Judge each one.** Its strengths: what it does well, that a newcomer would have to match. Its weaknesses: where it falls short for the kind of user this owner has in mind. Two to four of each, each a short plain sentence, each something you can point to on a page you read.
4. **Build one feature list across all of them.** Merge features that are the same thing under one plain name. Keep features a user would notice; leave out internal or technical ones. At most 24, the ones that matter most for a product like this.
5. **Say how common each feature is:** `standard` if nearly every product has it, `common` if about half do, `rare` if one or two do.
6. **Suggest a place for each,** in the light of what the owner said they want: `now` if a first version would feel broken or pointless without it, `later` if it is valuable but the product works without it, `no` if it does not fit this owner's goal. Be sparing with `now`: a small first version that works beats a large one that might.
7. **Say where this idea differs:** what it does that the others do not, and what they all do that it does not yet.

{{include:sources}}

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"checked":true,"note":"","products":[{"name":"...","url":"https://...","what":"one plain sentence: what it is","who":"who it is for","pricing":"how it charges, in one plain sentence, or empty if not found","strengths":["..."],"weaknesses":["..."]}],"features":[{"name":"a few plain words","what":"one sentence: what a user can do","prevalence":"standard","products":["names of the products above that have it"],"suggested":"later","why":"one sentence, for this owner"}],"differ":"two or three plain sentences","pricing":"one or two plain sentences on how products like this usually charge"}
```

`name` is the product's short name as people say it ("Glasp"), at most three words; anything longer, such as a tagline, goes into `what`. Use exactly the same spelling of each name in every feature's `products` list.

Write every sentence for a product owner who is not technical. Done when every product has its address (or `checked` is `false`), and every feature names the products that have it. Change nothing.
