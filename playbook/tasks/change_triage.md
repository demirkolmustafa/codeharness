# Task: size up a request for a product that is already built

The product is finished and in the current directory. The product owner now asks for this:

{{request}}

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/ux.md` and `docs/architecture.md`, and look at the code as far as you need to judge the size of the request. You change nothing.

## 1. Say how big it is

- `small`: a fault to put right, or a change to wording, a limit or a detail of something that exists. It fits the present design and needs one or two tickets.
- `large`: something the product cannot do today: a new capability, a new screen, a new outside service, or new kinds of stored data. It needs new examples the owner must agree to, and the design may have to grow.

When in doubt between the two, choose `large`: the owner then gets questions and a design check, which cost less than a wrong guess.

## 2. Ask only what you must

A `small` request normally needs no questions. For a `large` one, ask the decisions the request leaves open and that only the product owner can make: what exactly the user can do, the limits, what happens in the awkward cases, and anything it changes about data, privacy or cost. At most 4, and none that the documents already answer.

{{include:questions}}

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"size":"small","summary":"...","questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

`summary`: one plain sentence saying what will be different for a user once this is done. `context`, `options` and `recommended` are optional. An empty `questions` list is the right answer when nothing is open.

Done when the size follows from something you can point to in the product, and every question is one the documents cannot answer.
