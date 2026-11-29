# Task: sketch the screens

The product owner learns by seeing. From what you write here they will be shown a simple sketch of every screen of the product, with arrows for how a person moves between them, before anything is built. They approve pictures, not a description.

Read `docs/ux.md`, `docs/brief.md` and `docs/spec-examples.md`. If the product has no screen at all (for example a command-line tool or a background service), return `{"applicable": false, "screens": [], "flows": []}` and nothing more.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{
  "applicable": true,
  "screens": [{"id": "settings", "name": "Settings", "purpose": "...", "elements": [{"type": "heading", "label": "Your key"}, {"type": "input", "label": "API key", "note": "hidden as you type"}, {"type": "button", "label": "Save", "primary": true}]}],
  "flows": [{"from": "panel", "to": "settings", "action": "presses the gear"}]
}
```

**`screens`**: every distinct screen, panel, dialog or state a person can be in, in the order they would meet them; at most 12. A screen that looks very different when empty, loading or in error is worth its own entry.

- `id`: short, lowercase, hyphens only. `name`: what a user would call it. `purpose`: one plain sentence: what the person is there to do.
- `elements`: what is on the screen, top to bottom, at most 12. Each has a `type` and a `label` with the real words the user will read, exactly as in the UX design. `type` is one of:
  - `heading`, `text` (a sentence or paragraph), `input` (something to type into), `button`, `toggle` (on/off), `choice` (pick one of several; put the options in `note`), `list` (repeating items; describe one item in `note`), `image`, `badge` (a small status mark), `nav` (links to other screens), `message` (an error, warning or confirmation the product shows).
  - `note`: optional, a few words about how it behaves. `primary: true` on the one main button.

**`flows`**: how a person gets from one screen to another. `from` and `to` are screen ids; `action` says what the person does, in a few words. At most 20.

Sketch what the design says: every screen and element comes from the UX design or the examples.

Done when every screen in `docs/ux.md` has a sketch with its real wording, and every screen can be reached by a flow.
