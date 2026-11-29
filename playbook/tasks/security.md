# Task: security audit

Audit the whole codebase in the current directory by reading it. Do not attack a running copy; the penetration tester does that next and will use your findings. Read `docs/architecture.md` for the intended security design and check that the code actually follows it.

Automated scanners already ran. Their results:

{{scannerResults}}

Produce:

1. `docs/security-report.md`: a plain-language report with a summary, each finding (what it is, where, why it matters, how to fix it), what was checked, and what could not be checked.
2. `{{outputFile}}` as JSON, exactly in this shape:

```json
{"verdict":"pass","summary":"...","findings":[{"severity":"high","title":"...","file":"path","recommendation":"..."}]}
```

`verdict` is `fail` if there is any `critical` or `high` finding, otherwise `pass`. Do not modify source code.

If `docs/threat-model.md` exists, go through it threat by threat. For each, find the protection in the code and judge whether it really stops the threat. Report a missing or ineffective protection as a finding, naming the threat's id, with the severity the threat model gave it. Then look for what the threat model missed.
