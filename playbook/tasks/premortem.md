# Task: imagine the project failed, and say why

The plan is written and nothing is built yet. Imagine it is some weeks from now and this project has gone badly: it took far longer than it should have, it got stuck again and again, or what came out is not what the product owner wanted. Your job is to work out, now, the most likely reasons, while each can still be prevented cheaply.

The plan:

{{tickets}}

Read `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/architecture.md`, `docs/ux.md` and, if it exists, `docs/threat-model.md`. Look hard at the places where projects like this one usually go wrong:

- **An example that can be read two ways,** or that nobody could write a reliable test for (anything about looks, timing, or "exactly as before").
- **A ticket that is too big,** does two things, or cannot be tested on its own.
- **A dependency on something outside the team's control:** an outside service, a key, a price, an account, a website whose pages change.
- **Something that cannot run where the team works:** a browser, a device, a paid service, a network connection.
- **A part of the design nobody has tried:** a technique chosen on paper that might not work as assumed.
- **Tickets that will collide:** several changing the same files, or one long chain where each waits for the last.
- **Something the owner expects that no example covers.**

Name only risks you can point to in this plan and these documents. Leave out generic warnings that would apply to any project. Change nothing.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"risks":[{"title":"...","why":"...","likelihood":"likely","harm":"...","fix":"...","where":"T3"}]}
```

At most 6, most damaging first. Each field one plain sentence a product owner can follow:

- `title`: what goes wrong, in a few words.
- `why`: what in the plan or documents makes you expect it.
- `likelihood`: `likely` or `possible`.
- `harm`: what it would cost: time, rework, a stuck ticket, a product that misses the point.
- `fix`: the cheapest thing to do about it now. Concrete: reword an example, split a ticket, ask the owner one question, try the risky part first.
- `where`: the ticket or example id it concerns, or leave empty.

Done when each risk points at a named ticket, example or document passage, and each fix can be acted on today.
