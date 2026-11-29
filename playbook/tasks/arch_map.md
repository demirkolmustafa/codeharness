# Task: describe the architecture as a picture

The product owner learns by seeing. They will be shown a drawing of the system made from what you write here: boxes in five rows (the people, what they see, the logic, what is stored, outside services), lines between them, and a step-by-step walk of one action through the boxes. They do not read code.

Read `docs/architecture.md`, every decision record under `docs/adr/`, `docs/ux.md`, `docs/brief.md` and `docs/spec-examples.md`. If code already exists, look at it too, so the picture shows the system as it really is. You only describe; the result file is the one file you write.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{
  "title": "...",
  "nodes": [{"id": "feed-reader", "name": "Feed reader", "layer": "logic", "does": "...", "why": "...", "holds": "...", "paths": ["src/content/"]}],
  "links": [{"from": "feed-reader", "to": "checker", "label": "the text of a post"}],
  "decisions": [{"title": "...", "node": "checker", "chose": "...", "rejected": "...", "cost": "...", "lockIn": "..."}],
  "walkthroughs": [{"example": "E1", "title": "...", "steps": [{"node": "feed-reader", "text": "..."}]}]
}
```

**`nodes`**: the parts of the system, between 5 and 14. Fewer, larger boxes are better than many small ones: merge parts the owner has no reason to tell apart.

- `id`: short, lowercase, hyphens only. `name`: two or three plain words, as you would say it aloud.
- `layer`: exactly one of `people` (who uses it), `screens` (what a person sees and touches), `logic` (the rules and the work done behind the screens), `data` (what is kept, and where), `outside` (services and systems that are not part of this product).
- `does`: one or two plain sentences: what this part does for the user.
- `why`: one sentence: why it is a part of its own.
- `holds`: optional. What it stores or sends, in plain words, and whether any of it is personal or secret.
- `paths`: the folders or files of the project that make up this part, as in the architecture document. Leave empty for `people` and `outside`.

**`links`**: what passes between the parts. `from` and `to` are node ids; `label` says what travels, in a few plain words ("the text of a post", "a verdict", "the user's key"). Only real connections; at most 20.

**`decisions`**: one entry per decision record. `node`: the id of the part it concerns most. `chose`: what was chosen. `rejected`: the main alternative and why it lost. `cost`: what it costs in money or effort, or "nothing extra". `lockIn`: what would be hard to change later, or "none". Each in one plain sentence.

**`walkthroughs`**: for up to four of the approved examples that best show how the system works, the path one action takes. `example`: the example's id. `title`: the action in a few words. `steps`: 3 to 8 steps in order; each names the node where it happens and says in one plain sentence what happens there. Consecutive steps should be connected by a link.

Plain language everywhere, in the product's own words from the glossary: say what a part does for the user, and explain any technical term in a few words. File names appear in `paths` only.

Done when every module in `docs/architecture.md` is inside some box, every decision record has an entry, and every walkthrough step sits on a box that a link reaches.
