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

| Stage | Roles | Output |
|---|---|---|
| Discover | Product analyst | An interview in rounds: each round asks everything that can be asked given your answers so far, until nothing is left to assume. Then `docs/brief.md` (goal, users, constraints) and `docs/glossary.md` |
| Specify | Analyst, QA engineer, architect | Three separate viewpoints (business need, what could go wrong, feasibility). Points they disagree on, or that can be read two ways, come to you as further rounds of questions. Then `docs/spec.md` and a set of key examples in Given / When / Then form |
| Ideas | Product analyst | With the specification drafted, up to eight further things the product could do. You sort each one: implement now, a later version, or don't implement. Ideas chosen for now get their own rounds of questions and are written into the specification, which you then approve once. All three lists are kept in `docs/ideas.md` |
| Architect | UX designer, architect | `docs/ux.md` (users, flows, states, wording, accessibility), then `docs/architecture.md`, decision records in `docs/adr/`, the dependency manifest and `.harness/checks.json` |
| Plan | Planner | Tickets. Every example belongs to a ticket; every ticket lists the files it may change and which kind of developer builds it |
| Build | QA engineer; backend, frontend and DevOps developers; reviewer | Per ticket: acceptance tests written first by the QA engineer, then implementation by the developer of the ticket's discipline, checks, review, merge |
| Improve | Architect, developers, reviewer | With everything built, the architect reviews the code as a whole (starting with the most-changed files, and using notes the reviewers left) and proposes up to five refactors. You choose which to carry out. Each becomes a ticket whose one rule is that behaviour must not change |
| Test | Persona tester, UX tester | Each persona in `playbook/personas/` uses the finished product their own way, and a UX tester checks it against the design. Serious findings go to the right developer and everything is tested again. `docs/test-report.md` |
| Secure | Security auditor, penetration tester | Secret scan and dependency audit, a code audit (`docs/security-report.md`), then an attack on a locally running copy (`docs/pentest-report.md`) |
| Document | Technical writer, QA engineer | `README.md`, `docs/user-guide.md`, `docs/admin-guide.md` and `docs/developer-guide.md`, written from the finished product. A second agent follows each guide step by step; what does not work goes back to the writer |
| Done | (generated) | `docs/delivery-record.md`: each example traced to its ticket, checks and review |

**The team.** Fourteen roles in five groups, each assignable to its own agent, account and model:

- *Define*: product analyst, UX designer, architect, planner.
- *Build*: QA engineer, backend developer, frontend developer, DevOps engineer, code reviewer.
- *Test*: persona tester, UX tester.
- *Secure*: security auditor, penetration tester.
- *Document*: technical writer.

**Refactoring is its own step, not part of building.** Developers are told not to reorganise existing code while building a ticket, and the reviewer records structural observations as notes instead of sending a ticket back. Those notes feed the Improve stage. A refactor ticket goes through the same checks as any other, and the acceptance tests, which the developer cannot edit, must still pass on a clean copy; that is what shows behaviour did not change, as far as the examples cover it. A refactor that cannot be made to pass is dropped and the code is left as it was: an optional improvement never blocks delivery. When you are not asked (mostly autonomous mode), only proposals rated high value and low risk are carried out, and never more than four.

**Personas.** The persona tester plays each file in `playbook/personas/` in turn: administrator, power user, everyday user, first-time user and assistive-technology user. Each has its own goals, knowledge and behaviour. A persona that does not exist for a product reports itself as not applicable. Add a file to add a persona; delete one to drop it. Each persona is one more agent run per test round.

**What the testers can and cannot do.** Persona, UX and penetration testers are told to run the product and use it, and to state what they actually ran versus only read. How far they get depends on the product and the agent's tools: a command-line tool or an API can be exercised directly; a web or mobile interface may only be partly exercisable. Their reports show this per tester. The penetration tester may attack only a copy it starts itself on this computer.

**DevOps scope.** The DevOps engineer writes build scripts, check pipelines, container definitions and environment configuration. It does not deploy, publish or call a cloud provider.

**Questions instead of interpretation.** Agents are told never to settle an ambiguity themselves. If a written brief or specification still rests on an assumption, the harness does not show it for approval: the assumption comes back to you as a question, the interview resumes, and the document is rewritten from your answers. This is checked two ways: the agent hands unsettled points back as questions, and the harness also reads the document for anything under a heading such as "Assumptions" or "Open questions", so it does not depend on the agent following instructions. Assumptions remain in a document only if you press *Send answers and stop asking* or the round limit in settings (default 6) is reached, and the approval screen then says how many remain.

**The examples are the contract.** When the specification is approved it is frozen and versioned. Acceptance tests are written from the examples by a different agent than the one that writes the code, before the code exists. Neither can be edited by the developer agent.

**Autonomy** is a per-project setting you can change at any time:

- *Approve every stage*: you approve each stage and each ticket.
- *Key decisions only*: you approve the specification (after sorting the ideas), the architecture, which code improvements to make, and the security report.
- *Mostly autonomous*: after the interview it runs to the end and stops only when blocked.

**Seven things always come to you, at every autonomy level:**

0. Further ideas for the product: only you decide what is added, kept for later or dropped.

1. An agent asks to change the approved specification or its acceptance tests.
2. A ticket touches login, permissions, payments or personal data (flagged by the planner, plus a keyword check).
3. A ticket changes a dependency file, or an agent asks to add a package or external service.
4. The security audit or the penetration test reports a critical or high finding.
5. Testers find serious problems that the capped rounds of automatic fixes did not resolve.
6. Following the documentation still fails after the capped rounds of corrections.

**Any model in any role.** The harness does not call models itself. Each role is assigned an agent CLI and optionally a model. OpenCode covers direct API keys and local models; the others use your existing subscriptions. The harness stores no key for a model unless you add one yourself under **Agents & settings**. Keys for the outside services a product uses are kept per project (see *Real sites and services*).

**Brakes that do not depend on an agent behaving.**

- **Checks run on a clean copy of one exact commit.** After every ticket, and again on the combined result, the project's check commands (`.harness/checks.json`) run in a fresh checkout that contains only committed files. Anything the agent left in its working folder (installed packages, untracked files, caches) is not there. "Tests pass" is never taken on an agent's word or on the state of its folder.
- **Every result names the commit it is about.** A ticket records the commit that passed and the main-branch commit it was built on. If either has moved by the time the ticket is merged, the old result is not used: the branch is brought up to date and checked again.
- **Each example is matched to a line of test output.** Acceptance tests are named with their example id, and the harness records the line that shows each one passing or failing. An example with no matching line is reported as "no test line seen", never as passed.
- **The main branch is checked before a ticket starts.** If it already fails, the work stops and says so, instead of blaming the ticket and spending its repair attempts.
- **Repairs stop when they stop helping.** Fix loops are capped (default 3 attempts), and end earlier if an attempt fails in exactly the same way as the one before it.
- **A separate reviewer run reads each change before it can merge.**
- **Each task may only change certain paths; anything else is reverted,** even if the agent committed it. A developer agent cannot edit the specification, the acceptance tests or the checks.
- **Interrupted work resumes.** Work already committed for a ticket is checked and reviewed, not rebuilt; testers and the security audit that already reported on the same content are not run again.

Limits of this: the clean copy runs on the same computer as the same user, not on a separate machine, and dependencies are installed again for every check, which is slower. Matching examples to test lines recognises the common pass and fail markers of test runners; an unusual output format shows up as "no test line seen" and a warning on the ticket.

## Interruptions, handoffs and stuck work

- **A journal of intent and result.** Before each agent run and each merge the harness writes down what it is about to do, and afterwards how it ended (`journal.jsonl` in the project's data folder). After a crash, anything started and not finished is checked against reality before anything is retried: git is asked whether an interrupted merge actually happened, and an agent process that is still running without supervision is stopped.
- **Stopping the harness stops the agents.** Agents run in their own process groups and are stopped when the harness is.
- **A handoff for every fresh session.** Before each repair attempt the harness writes `.harness/tmp/handoff.md` in the ticket's working copy from its own records: the goal, the limits, what changed, which checks ran and how they ended, and what was already tried. The full output of each check is saved beside it for the agent to search.
- **Stuck detection.** A repair that fails with the same error as the one before it, or that changes no code, ends the attempts early. The message to you names the failing command and lists what was tried.
- **Evidence you can read.** Each ticket shows the commands that were run, their exit status and output, the commit they ran on, and a summary of what changed.

## Evals from your own work

Every merged ticket that has examples is saved as an eval case: the exact commit it started from, with its acceptance tests already in place, plus its instructions. On the **Evals** page you can run a case again, several times, with your current settings. Each run is one attempt with no repairs, in a clean copy, judged by the project's own checks. Results are grouped by setup (tool, model, account, voice, and a fingerprint of the instructions that changes when you edit the playbook) and show how many runs passed, typical time, tokens, and how often the agent stopped to ask.

Use it before trusting a change of model or prompt. A case measures the developer agent on one ticket only, not the whole pipeline, and it needs the original project folder to still exist.

## What agents can reach

Agents are started without credentials unrelated to their job (cloud accounts, source hosting, databases, the SSH agent), and a project's own test commands are started with none at all. Each run's log lists the variable names withheld; you can pass specific ones through in settings. This is removal from the environment, not a sandbox: files in your home folder are still readable.

## Real sites and services

A product that works with something outside your computer (a site it reads or acts on, a service it calls) is built and tested against copies of it, because a test must give the same answer every time. That is also how a product can pass every test and still not work: the copy was written from memory, and the real place is different. Three steps close that gap. None of them can hold a project up.

| When | Who | What |
|---|---|---|
| After the architecture | Architect | Lists the real sites and services the product depends on, and the keys it needs. You see the list at the architecture approval and under **The real thing** on the Overview tab, where you can untick a place or add one |
| Before the plan | QA engineer | Opens each place and writes down what is really there (`docs/real-world.md`). The planner and the developers build against that file |
| With the finished product, in every round of testing | QA engineer | Tries the product on the real places. What fails goes to the developers like any other finding |

- **What you switch on.** Under **Agents & settings**, give the QA engineer the browser: a clean one, or one you sign in to once in a window the harness opens (a profile of its own, apart from your everyday browser). Without a browser, or without a key a service needs, the step does not run and the project carries on. The result is then marked "on a copy only", with the reason and what you can do about it.
- **"Real or copy" on every proof.** Each example on a ticket carries one of four labels: *nothing outside involved*, *also on the real thing*, *fails on the real thing* or *on a copy only*.
- **The harness counts for itself.** A guard on the tester's browser writes down every page that opened, every request it stopped and every change it let through. A site where no page opened is not counted as seen, whatever the tester reports. A service is called from a program and not from the browser, so there the harness has no count of its own and says "as the tester reports".
- **A change on a real site needs your yes.** An agent's browser may read any page. Anything that would change something on a site other than this computer (posting, sending, saving, buying) is stopped until you allow it. The agent asks, and a card appears at the top of the project page with three answers: allow this one step (open for five minutes), allow the site for the whole project, or no. A request nobody answers ends after ten minutes, and the agent carries on without that step. The record shows what the browser really sent while the permission was open.
- **Keys.** A key for an outside service is stored per project, in a file only your user can read (`secrets.json` in the project's data folder). After you store it, only its last four characters are shown. Keys are handed only to the two steps that go to the real places, as a file that is deleted after the run. They are taken out of logs, diaries and reports, and out of any file an agent tries to commit.

**Limits.**

- This is a brake, not a wall. The guard covers ordinary web requests from the browser the harness hands out. It does not cover connections that stay open (web sockets), and an agent also has a command line, which is not behind the guard.
- While a permission is open, the site's own pages can send their background requests too (visit counters and the like). The guard cannot tell those from the step the agent asked for. The record lists everything that was sent.
- An agent that was handed a key can read it, and what an agent reads goes to the company whose model it uses. Use keys made for testing, with the smallest rights and the lowest spending limit the service offers.
- The harness cannot tell whether a site's terms allow automated use. Check that yourself, and prefer a test account to your own.
- Asking for permission works with Claude Code. With Codex the browser's changes to a real site are simply blocked. Gemini CLI and OpenCode are not handed a browser.
- A product that is a browser extension is not installed in the tester's browser. The tester runs the extension's page code on the real page instead, and says so in its report.
- You can switch the three steps off under **Agents & settings** (*Check the product on the real thing*).

## Several agents at once

Under **Agents & settings**, *Agents working at the same time* (default 1) lets one project use several agents in parallel:

- **Tickets** that do not depend on each other and do not share any permitted file are built side by side, each in its own copy of the code on its own branch.
- **Merging is never parallel.** Finished tickets are merged one after another, and each one after the first is brought up to date with the main branch and checked again before it goes in. If two tickets turn out to conflict, the later one goes back to its developer.
- **Testers** (the personas and the UX tester) and the two specification challenges also run side by side, each in a throwaway copy, with a different port number suggested to each tester.
- **Accounts.** Where a role's fallbacks use the same tool and model as its first choice, parallel agents are spread across those accounts. Fallbacks on a different tool or model are only used when a limit is hit.
- **Approvals** for tickets that finished together are queued and shown one after another.

It is faster, not cheaper. How much faster depends on how many tickets are independent; the first ticket, which sets the project up, always runs alone. Two testers that both start a product which ignores the suggested port can still collide.

## How agents talk while working

Agents narrate as they work, and that narration costs tokens. Under **Agents & settings** you choose its style: *Ultracave* (the default: fragments, one word where one is enough, each fact once), *Caveman* (terse but grammatical) or *Normal*. The styles follow the approach of the open-source [Caveman](https://github.com/JuliusBrussee/caveman) project (Apache-2.0); the rules here are written for this harness and live in `playbook/style/`. CodeHarness is not affiliated with that project.

The compressed style applies only to the agents' terminal commentary, which appears in run logs, and to three working papers that only another agent reads. **Everything you read or answer is always in plain language**: questions and their options, every document under `docs/`, reports, findings, approval summaries, and anything written into the product (code comments, user-facing text). That rule is added to every prompt in every style.

What to expect: most of what an agent produces is file content, which stays uncompressed, so the saving is in the commentary only. Whether a given model follows the style is up to the model; the harness does not check prose style.

## Progress dashboard

Each project opens on a **Progress** tab: definitions completed, work items (in progress, blocked, completed), acceptance examples verified, and effort, followed by one stacked bar per work package (the module the planner assigned each ticket to) with an All / Active / Blocked filter. An example counts as verified only when its ticket is merged and the acceptance tests for that ticket passed; nothing on the dashboard comes from an agent's own report.

## Tool versions, model lists and the recommended setup

Under **Agents & settings**:

- **Update notices and updating.** For each installed tool the harness shows its version and whether a newer one is published (looked up from the npm registry, at most every six hours). *Update now* runs the tool's own update command on this computer and re-reads its version and model list. It is refused while agents are working. For Gemini CLI the command assumes an npm installation.
- **Default-model warning.** If a tool's own default model is one its installed version does not know (typical when an older command-line tool shares settings with a newer app), the harness says so before a run fails on it.
- **Compatibility check.** The harness reads each tool's own help text and warns if an option it relies on is no longer listed. That is how you find out an update changed something, before a project fails on it.
- **Model dropdowns.** The model boxes offer what each tool reports: Codex and OpenCode list their models, newer Gemini CLI versions do, and Claude Code names the aliases it accepts. You can still type any name. A tool listing a model does not mean your subscription includes it; *Check now* on the Accounts & usage page tests that.
- **Recommended setup.** You choose a strongest, balanced and fastest model per tool (pre-filled from the tool's list where possible), and one button assigns all fourteen roles, with the other installed tools as fallbacks at the same tier. The rules: the strongest model where a mistake is expensive and runs are few (analyst, architect, planner, reviewer, security auditor, penetration tester); a balanced one for building; a fast one for persona testing, which repeats; and a checker never on the same tool as what it checks. These are judgements, not benchmark results. The Accounts & usage page and each project's delivery record are there to compare setups on your own projects.

## Board, dependencies and timeline

The **Tickets** tab has three views:

- **Board.** Each ticket card carries a strip of the six steps every ticket goes through: tests written, built, checked, reviewed, approved, merged. It shows where the ticket is now and, if it is stuck, at which step. Cards cannot be dragged: a ticket's position comes from recorded results, not from someone moving it.
- **Dependencies.** Tickets laid out in columns by what must come first, with how many could be built side by side and the longest chain. It is also shown at the Plan approval, with warnings for a plan that is one long chain, tickets without examples, and tickets marked sensitive. Columns are order, not dates.
- **Timeline.** Every agent run drawn from its real start and end time, one row per ticket, so you can see where the time went and what ran in parallel. Long pauses with nothing running are shortened and marked.

There is deliberately no date-based Gantt chart: agents have no reliable duration estimates, so a schedule would be invented.

## Accounts, fallbacks and usage

Under **Agents & settings**:

- **Accounts.** An account is a separate sign-in for one agent tool, kept in its own folder through an environment variable (`CLAUDE_CONFIG_DIR` for Claude Code, `CODEX_HOME` for Codex).
- **Fallbacks.** Each role has a primary account and an ordered list of fallbacks. When an account reaches its usage limit the harness rests it until the reset time and continues with the next one. If all are resting, the project stops with a clear message.
- **Accounts & usage page.** One card per subscription, grouped by tool: a bar for each usage window the tool reports with its reset time, whether the account is resting and when it is usable again, and consumption (runs, agent time, tokens, cost estimate, activity per day). *Check now* sends one tiny request to read an account's current limits.

**Choosing an account before a limit is hit.** Among a role's interchangeable accounts (same tool and model), the harness avoids one whose usage window is nearly full (95% by default, shown as a marker on each bar), then prefers one no other agent is using, then the one whose allowance resets soonest. A fallback on a different tool or model is only used once a limit is actually reached.

**Waiting for a reset.** Optionally, when every account for a role is resting, the project pauses until the earliest one is usable again and carries on by itself, up to a number of hours you set. The harness must stay running during the wait.

What this does not do: it cannot move a run to another account partway through, since that would need a proxy holding your sign-in tokens. A run that hits a limit is repeated on the next account from the work already saved.

**Limit resets.** Some subscriptions include resets that restore a usage limit early. They exist only as buttons in the provider's own app (in the Claude app under Settings, Usage, Limit resets; in Codex under Usage & billing, Usage limit resets). The harness cannot press them and does not know how many you have. When an account is resting, its card says where to find them and offers *I used a reset: check again*, which sends one small request and puts the account back to work only if the limit is really gone.

Limits on what is measured: token, cost and usage-window figures are read from Claude Code only, because it is the only tool whose output format was verified. For the other tools the harness records time and run counts, and detects limits by looking for limit wording in a failed run's output, which is a heuristic. Figures cover only what ran through the harness.

Check each provider's terms before using several accounts of the same service to get past usage limits; whether that is allowed has not been verified here. Falling back from one provider to another raises no such question.

## Editing the team's behaviour

The `playbook/` folder is plain Markdown. `playbook/roles/` says how each agent behaves; `playbook/tasks/` says what to do in each step. Edit them freely; no code change is needed.

## Security: read this

- The server listens on `127.0.0.1` only and rejects requests from other hosts or origins. **Do not expose it to a network as it is.** It has no login. Moving to a remote Linux server needs authentication and isolation first (see the roadmap).
- Coding agents run commands on your computer with your user's permissions. Codex runs in its own `workspace-write` sandbox. Claude Code, Gemini CLI and OpenCode run with file edits and shell commands auto-approved and are **not** sandboxed by this harness. Run the harness in a container or VM if that matters to you.
- The check commands in `.harness/checks.json` are written by the architect agent and executed by the harness. You see that file at the architecture gate.
- The built-in secret scan uses a handful of common patterns. It is not a replacement for a dedicated scanner. Dependency auditing currently exists for npm projects only; for other stacks the report states that dependencies were not verified.

## What has and has not been verified

- Verified: the full pipeline with simulated agents, the hard stops, tamper reversal and account switching (the automated tests, `npm test`, and browser walkthroughs); a real task through the **Claude Code** adapter, including its usage and limit data.
- Verified with a real agent, on a stand-in site: the steps under *Real sites and services* were run with Claude Code (its small model) and a real browser against a small site started on the same computer, which the harness treats as an outside site. The first look found where the page differed from the design. The check of the finished product found the fault that this difference causes. A comment reached the site only after the permission was given, also when the answer took two and a half minutes, and not at all after a "no". The page's own background request was stopped until then.
- Not yet verified for those steps: a site on the internet, a browser you signed in to, a real service called with a stored key, and Codex as the tester.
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
2. Usage and limit parsing for Codex, Gemini CLI and OpenCode.
3. Follow-up interview rounds; architecture options presented side by side; throwaway prototypes for open design questions.
4. Parallel tickets in git worktrees with a limit on work in progress.
5. Lessons carried from one project to the next.
6. Dedicated scanners (static analysis, secret scanning, per-stack dependency audit).
7. Remote operation on a Linux server: login, HTTPS, each run in a container.
8. Stack-specific playbooks for web, mobile, API and ML projects.

## Where the method comes from

The practices are written in the playbook in this project's own words. Their sources:

- *Specification by Example* (Gojko Adzic): scope derived from a goal, several viewpoints on the specification, a small set of precise key examples, examples that double as acceptance tests and documentation.
- *Extreme Programming Explained* (Kent Beck): a failing test first, small steps, checks run constantly, quality fixed and scope negotiable, overlapping independent checks.
- *Team Topologies* (Skelton and Pais): one owner per part, small explicit interfaces, limiting what any one worker must hold in mind. Here that becomes per-ticket file ownership and modules with one responsibility.
- *The Principles of Product Development Flow* (Donald Reinertsen): small batches, fast feedback, decision rules so routine decisions do not queue for one person. Here that becomes autonomy levels plus fixed hard stops.
- [mattpocock/skills](https://github.com/mattpocock/skills) and [affaan-m/ECC](https://github.com/affaan-m/ecc) (both MIT): interview before building, a shared glossary, deep modules, tracer-bullet tickets, two-axis review, looking for silent failures, and reviewing a finished codebase for modules worth deepening, with refactoring kept out of the test-first loop. Their ideas were ported into the playbook; their code is not used.

These books describe human teams. Applying them to AI agents is an interpretation that this project is testing, not something the books claim.
