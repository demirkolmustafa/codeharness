# Task: security audit

Audit the whole codebase in the current directory by reading it. Attacking a running copy is the penetration tester's job, which comes next and builds on your findings. Read `docs/architecture.md` for the intended security design and check that the code actually follows it.

Automated scanners already ran. Their results:

{{scannerResults}}

Produce:

1. `docs/security-report.md`: a plain-language report with a summary, each finding (what it is, where, why it matters, how to fix it), what was checked, and what could not be checked.
2. `{{outputFile}}` as JSON, exactly in this shape:

```json
{"verdict":"pass","summary":"...","findings":[{"severity":"high","title":"...","file":"path","recommendation":"..."}]}
```

`verdict` is `fail` if there is any `critical` or `high` finding, otherwise `pass`.

If `docs/threat-model.md` exists, go through it threat by threat. For each, find the protection in the code and judge whether it really stops the threat. Report a missing or ineffective protection as a finding, naming the threat's id, with the severity the threat model gave it. Then look for what the threat model missed.

Done when every entry point in the architecture, every item in your role's checklist and every threat in the threat model has a finding or a line under "what was checked", and the report says what could not be checked. The two files above are the only ones you write.
