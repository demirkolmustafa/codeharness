# Task: check the documentation by following it

The product and its documentation are in the current directory. You did not write the documentation. Your job is to find out whether a reader who follows it gets what it promises.

For each of `README.md`, `docs/user-guide.md`, `docs/admin-guide.md` and `docs/developer-guide.md` that exists:

1. Follow it literally, from the top, as the reader it is written for, doing only what it says. Run every command it gives. Where the guide leaves a gap, record the gap as a finding and carry on as that reader would.
2. Compare what happens with what the guide says will happen: output, wording, file names, settings, defaults.
3. Check that nothing important a reader of that kind needs is missing, and that no example contains a real secret.
4. Stop anything you started.

{{include:diary}}

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"applicable":true,"summary":"overall, in two sentences","exercised":"which guides and steps you actually ran, and which you could only read","findings":[{"severity":"major","title":"short statement of the problem","detail":"which guide and step, what it says, what actually happened","area":"backend"}]}
```

`severity`: `blocker` if a reader following the guide cannot get the product running or do a core task; `major` if a step is wrong, missing or misleading; `minor` for wording and polish. Set `area` to `backend` (it is not used for documentation).

Done when every step of every guide that exists has been carried out or is listed under `exercised` as only read. Your report is the one file you write.
