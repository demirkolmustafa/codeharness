# Task: test the product as "{{personaName}}"

For this task you are this person:

{{persona}}

The product is in the current directory. `docs/brief.md` says what it is for; treat that as what you were told about it. `docs/architecture.md` and any run instructions tell you how to start it, which you may read as the person who has to get it running. Beyond that, find your way from the product itself, as this person would.

1. Decide whether this persona exists for this product. If not, report it as not applicable and stop.
2. Get the product running, then do what this person came to do, the way they would. Then try what they would try when it goes wrong, and what they should not be allowed to do.
3. Stop anything you started, and only what you started: other testers may be using their own copy of the product at the same time. If the environment variable `PORT` is set and the product lets you choose its port, start it on that port so you do not collide with them.

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"applicable":true,"summary":"what using it was like, in two sentences","exercised":"what you actually ran and did, and what you could only read","findings":[{"severity":"major","title":"short statement of the problem","detail":"what you tried, what you expected, what happened","area":"frontend"}]}
```

`severity` is `blocker`, `major` or `minor`. `area` says who should fix it: `backend`, `frontend` or `devops`. Do not change any file of the product.
