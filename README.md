# CodeHarness

A visual, multi-agent software development harness. You are the product owner; a team of AI agents interviews you, writes the specification, designs the architecture, builds in small tested tickets, reviews its own work and audits it for security. You use it in the browser.

This is version 0.1: a thin slice through every stage. Each stage works, and each is deliberately simple.

## Quick start (macOS or Linux)

You need [Node.js](https://nodejs.org) 22 or newer and git.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:4317, create a project and tick **Demo mode**. Demo mode uses simulated agents: no AI, no cost, about a minute. It builds the same tiny example every time, so you can see all seven stages before connecting anything.

For real projects, install and sign in to at least one coding agent (Claude Code, OpenAI Codex, Gemini CLI or OpenCode) in your terminal, then assign agents to roles under **Agents & settings**.

## How it works

| Stage | Role | Output |
|---|---|---|
| Discover | Product analyst | Interview questions for you, then `docs/brief.md` and `docs/glossary.md` |
| Specify | Product analyst | `docs/spec.md`: user stories, acceptance criteria, out of scope |
| Architect | Architect | `docs/architecture.md`, decision records in `docs/adr/`, and `.harness/checks.json` |
| Plan | Planner | Tickets: thin vertical slices with dependencies |
| Build | Developer + Code reviewer | Per ticket: branch, test-first implementation, checks, review, merge |
| Secure | Security auditor | Secret scan, dependency audit, `docs/security-report.md` |

**Autonomy** is a per-project setting you can change at any time:

- *Approve every stage*: you approve each stage and each ticket.
- *Key decisions only*: you approve the specification, architecture and security report.
- *Mostly autonomous*: after the interview it runs to the end and stops only when blocked.

**Any model in any role.** The harness does not call models itself. Each role is assigned an agent CLI and optionally a model. OpenCode covers direct API keys and local models; the others use your existing subscriptions. The harness stores no API keys.

**Brakes that do not depend on an agent behaving.**

- The project's own check commands (`.harness/checks.json`) run after every ticket. "Tests pass" is never taken on an agent's word.
- A separate reviewer run reads each change before it can merge.
- Each task may only change certain paths; anything else is reverted. A developer agent cannot edit the checks to get a pass.
- Fix loops are capped (default 3 attempts), then the project stops and asks you.

## Editing the team's behaviour

The `playbook/` folder is plain Markdown. `playbook/roles/` says how each agent behaves; `playbook/tasks/` says what to do in each step. Edit them freely; no code change is needed.

## Security: read this

- The server listens on `127.0.0.1` only and rejects requests from other hosts or origins. **Do not expose it to a network as it is.** It has no login. Moving to a remote Linux server needs authentication and isolation first (see the roadmap).
- Coding agents run commands on your computer with your user's permissions. Codex runs in its own `workspace-write` sandbox. Claude Code, Gemini CLI and OpenCode run with file edits and shell commands auto-approved and are **not** sandboxed by this harness. Run the harness in a container or VM if that matters to you.
- The check commands in `.harness/checks.json` are written by the architect agent and executed by the harness. You see that file at the architecture gate.
- The built-in secret scan uses a handful of common patterns. It is not a replacement for a dedicated scanner. Dependency auditing currently exists for npm projects only; for other stacks the report states that dependencies were not verified.

## What has and has not been verified

- Verified: the full pipeline with simulated agents (automated tests and a browser walkthrough); the path guard, secret scanner and HTTP guards (tests); a real task through the **Claude Code** adapter.
- Not yet verified with a live run: the **Codex**, **Gemini CLI** and **OpenCode** adapters. Their command-line flags were taken from each tool's `--help` (Codex 0.172.0, Gemini CLI 0.71.1, OpenCode 1.19.6), but they have not been run signed-in. Expect to adjust `src/server/agents/cli.ts` or the *extra arguments* setting.
- Not yet run: a complete real project with real models end to end.

## Development

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run typecheck
```

Layout: `src/shared` (vocabulary and gate policy), `src/server/agents` (one adapter per agent CLI behind a single interface), `src/server/engine` (orchestrator, git, checks), `src/server/security` (scanners), `src/server/http` (API), `src/web` (React UI), `playbook` (prompts).

Harness state is kept in `~/.codeharness`; project folders in `~/codeharness-projects`. Override with `CODEHARNESS_HOME` and `CODEHARNESS_WORKSPACES`.

## Roadmap

1. Run a real project end to end on each agent CLI and fix what breaks.
2. Follow-up interview rounds; architecture options presented side by side.
3. Parallel tickets in git worktrees.
4. Dedicated scanners (static analysis, secret scanning, per-stack dependency audit).
5. Cost and token tracking per run.
6. Remote operation on a Linux server: login, HTTPS, each run in a container.
7. Stack-specific playbooks for web, mobile, API and ML projects.

## Influences

The process draws on ideas from two MIT-licensed projects, without copying their code: [mattpocock/skills](https://github.com/mattpocock/skills) (interview before building, a shared glossary, deep modules, tracer-bullet tickets, test-first, two-axis review, capped loops) and [affaan-m/ECC](https://github.com/affaan-m/ecc) (plan, test, implement, review, verify as a fixed loop; fresh-context review; specialised agent roles).
