# Task: try the finished product on the real thing

The product passed its own tests. Those tests use stand-ins for everything outside this computer, because a test must give the same answer every time. Your job is the part no stand-in can do: show whether the product works with the real sites and services, the way its user will meet them.

The product is in the current directory. Read `docs/architecture.md` and the run instructions to start it, and `docs/spec-examples.md` for what it must do.

## The places, and the examples that depend on each

{{places}}

{{look}}

## What to do

1. **Start the product** as its user would. If the environment variable `PORT` is set and the product lets you choose its port, start it on that port.
2. **For each place you can reach, do with the product what each listed example describes, against the real place.** Then look at the real place yourself and compare. Did the product get what is really there? Did it do what it says it did?
3. **Change nothing on a real site unless the example cannot be tried otherwise,** and then only with the product owner's permission, as your browser instructions say. If permission is declined or nobody answers, mark that example `not_tried` and say why.
4. **If the product runs inside someone else's page** (a browser extension, a script added to a site) and you cannot install it in your browser: take the part of the product that reads or changes the page, run exactly that code on the real page with your browser's `browser_evaluate` action, and compare what it returns with what you see on the page. Say in your report that the product itself was not installed, and which of its code you ran.
5. **Take pictures:** the real page, and what the product made of it.
6. **Stop what you started,** and only that.

Be exact about what you saw and what you concluded. An example `worked` only if you saw the product do it against the real place in this run. If you saw it only against a stand-in, or could not reach the place, it is `not_tried`.

**Write about the product, never about people.** Your report is saved in the project's files. A real site shows real people: leave out their names and what they wrote. Say "the newest post" or "the first author", not who it was or what it said. Any sample you write down uses made-up values.

{{include:diary}}

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"applicable":true,"summary":"...","exercised":"...","places":[{"id":"P1","reached":true,"why":"","signedIn":true,"saw":"...","result":"works","examples":[{"id":"E2","result":"worked","note":"..."}]}],"findings":[{"severity":"blocker","title":"...","detail":"...","area":"backend"}]}
```

- `summary`: for the product owner, two plain sentences: does it work for real, and what is the most important thing that does not.
- `exercised`: what you actually ran against the real places, and what you could not.
- `reached`: `true` only if you saw, in this run, the product working with that place or failing to. A sign-in page is not the place.
- `why`: for a place you could not reach, the reason: no browser; signed out; a key is not stored; the place refused.
- `saw`: for the product owner, two or three plain sentences about what happened there.
- `result`: `works`, `partly` or `fails`. Leave it out for a place you could not reach.
- `examples`: one entry for every example listed for that place: `worked`, `failed` or `not_tried`, with a short note.
- `findings`: one for each thing that does not work for real. Say what the product expected, what the real place has, and where in the product the difference bites. `severity` is `blocker` when the product's main job fails on the real thing, `major` when part of it does, `minor` for the rest. `area` says who should fix it: `backend`, `frontend` or `devops`.

A place you could not reach is not a fault of the product: it goes under `why`, not under `findings`.

Done when every place has an entry and every example listed for it is marked `worked`, `failed` or `not_tried`. Your report is the one file you write.
