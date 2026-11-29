# Task: give a second opinion on how serious these security findings are

The security auditor and the penetration tester reported the findings below as critical or high. A finding that serious stops the project for the product owner, so a second, independent judgment is wanted on each: is it really that serious **for this product**?

The findings:

{{findings}}

Read `docs/brief.md` for what the product is and who uses it, `docs/security-report.md` and `docs/pentest-report.md` for what was found, and then look at the code each finding points to. Judge each one yourself:

- Can it actually be reached and used against this product as it is built, and by whom?
- What is the worst that realistically follows: whose data, money or access is at risk, and how much?
- `critical`: an outsider can take over accounts, read or destroy other people's data, or spend the owner's money, without special access.
- `high`: serious harm is possible but needs some access, a particular situation, or a second mistake.
- `medium`: real, but the harm is limited or unlikely. `low`: worth tidying, little real risk.

Rate by reach and harm alone: the cost of fixing and the wish to be safe change no rating. You only judge; the result file is the one file you write.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"ratings":[{"n":1,"severity":"high","why":"..."}]}
```

`n` is the finding's number in the list above. `why`: one plain sentence a product owner can follow.

Done when every finding in the list has a rating, and each `why` names who could do it and what they would gain.
