# Task: check that the project's checks can run where you work

Before any ticket is built, find out whether the place you work in can run this project's own checks. Developers who cannot run a check sometimes mistake that for a problem with the product and stop. Finding it out once, now, prevents that.

Read `.harness/checks.json`. For each command in it (install, test, acceptance, and lint and typecheck if present), try to run it here. Most tests are expected to fail at this point because the product is not built yet: that is fine and is not what you are checking. You are checking whether the command can **run at all**: whether its tools are installed, whether it may open the local network port or start the browser it needs, whether it can download what it needs.

You only observe: the project stays exactly as it is, and repairs are for later.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"summary":"...","problems":[{"command":"npm run acceptance","reason":"...","kind":"sandbox"}]}
```

- `summary`: one plain sentence for the product owner.
- `problems`: one entry per command that cannot run here. Leave the list empty if everything can run.
- `reason`: what stops it, in one plain sentence.
- `kind`: `sandbox` (your environment forbids it: no network, no port, no browser), `missing_tool` (something is not installed on this computer), or `other`.

Done when every command in `.harness/checks.json` has been tried once and is either running or listed under `problems`.
