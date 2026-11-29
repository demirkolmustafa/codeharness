# Task: design the product's core module, one way

A first idea for an interface is rarely the best one. So the core of this product is being designed several times, by different designers who do not see each other's work, each pulling in a different direction. The architect then compares the designs and chooses. You produce one of them.

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/ux.md` and `docs/glossary.md`, and `docs/research.md` if it exists.

**The core module** is the one part that holds the product's main rule: the thing the product exists to do, which most of the approved examples pass through. Screens, storage and connections to outside services sit around it and are not it.

**Your direction:** {{constraint}}

Follow your direction fully, even where it costs something elsewhere. The value of this exercise is in designs that really differ.

{{include:design}}

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"module":"name of the core module, in the glossary's words","purpose":"one sentence: what it is responsible for","interface":"the entry points with their inputs and outputs, and what a caller must know: preconditions, ordering, how it fails","usage":"a short example of a caller using it for one approved example","hides":"what sits behind the interface that callers never see","dependencies":"what it needs handed in, and what stands in for each in tests","strengths":["..."],"costs":["..."],"forOwner":"two plain sentences for a product owner: what this design makes easy later, and what it makes harder"}
```

Write `interface` and `usage` as real code signatures in the language the product would most naturally use, or in clear pseudocode if that is undecided. `strengths` and `costs`: at most three each, honest about where this design is thin.

Done when the design covers every approved example that passes through the core module. Change nothing.
