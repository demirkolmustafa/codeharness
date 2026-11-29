# Task: UX test of the finished product

The product is in the current directory. Read `docs/ux.md` (the design it was built to), `docs/spec-examples.md` and `docs/glossary.md`. Use `docs/architecture.md` and any run instructions to start it.

1. Get the product running and walk every flow in `docs/ux.md` from start to finish, including the empty first-time state and the error paths.
2. Compare what was built with what was designed, state by state and word by word.
3. Check the usability and accessibility basics listed in your role.
4. Stop what you started, and only that: other testers may be using their own copy of the product at the same time. If the environment variable `PORT` is set and the product lets you choose its port, start it on that port.

{{include:browser}}

{{include:diary}}

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"applicable":true,"summary":"overall usability, in two sentences","exercised":"which flows you actually ran, and which you could only read","findings":[{"severity":"major","title":"short statement of the problem","detail":"where, what the design says, what the product does","area":"frontend"}]}
```

`severity` is `blocker`, `major` or `minor`. `area` says who should fix it: `backend`, `frontend` or `devops`.

Done when every flow in `docs/ux.md` has been walked on the running product, or is listed under `exercised` as only read. Your report is the one file you write.
