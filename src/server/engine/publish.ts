import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Project, Publish } from '../../shared/types.ts';
import { runProcess } from '../agents/process.ts';
import { getSettings } from '../agents/registry.ts';
import { listProjects } from '../core/store.ts';
import { describeFailures } from './checks.ts';
import { commitAll, shaOf, treeOf } from './git.ts';
import { dominantDiscipline, isAdvising, mustLoad, rememberVerified, verify } from './orchestrator.ts';
import { persist, runAgent } from './runner.ts';

// The last step, and an optional one: put the finished project on GitHub as a
// pull request, then keep an eye on it. Everything goes through the owner's
// own `gh` and `git`, signed in as them; the harness holds no GitHub token.
//
// Comments on a pull request can be written by strangers, so only the owner's
// own comments are ever passed to an agent, and they are passed as a
// description of a problem, not as instructions.

const GH = () => process.env.CODEHARNESS_GH ?? 'gh';
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

async function sh(command: string, args: string[], cwd: string, timeoutMs = 120_000): Promise<{ ok: boolean; out: string }> {
  try {
    const res = await runProcess(command, args, { cwd, timeoutMs, maxCapture: 2_000_000 });
    return { ok: res.exitCode === 0, out: res.output.trim() };
  } catch (err) {
    return { ok: false, out: err instanceof Error ? err.message : String(err) };
  }
}
const gh = (cwd: string, ...args: string[]) => sh(GH(), args, cwd);
/** Pushing uses the sign-in of `gh`, without changing the owner's git settings. */
const git = (cwd: string, ...args: string[]) => sh('git', ['-c', 'credential.helper=', '-c', `credential.helper=!${GH()} auth git-credential`, ...args], cwd);
const must = (r: { ok: boolean; out: string }, what: string): string => {
  if (!r.ok) throw new Error(`${what}\n\n${r.out.slice(-800)}`);
  return r.out;
};

const busy = new Set<string>();
async function exclusive<T>(id: string, work: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw new Error('Something is already being done with this pull request. Try again in a moment.');
  busy.add(id);
  try {
    return await work();
  } finally {
    busy.delete(id);
  }
}

/**
 * The pull request text: the smallest picture that shows what is in it, the
 * evidence that it works, and how dangerous it is to merge. Built from the
 * project's own records, so it claims nothing that was not measured.
 */
export function prBody(project: Project): string {
  const done = project.tickets.filter((t) => t.status === 'done');
  const parts = project.archMap?.nodes ?? [];
  const tree = parts.length
    ? parts.map((n, i) => `${i === parts.length - 1 ? '└──' : '├──'} ${n.name}${n.paths[0] ? ` (${n.paths[0]})` : ''}  # ${n.does}`)
    : done.map((t, i) => `${i === done.length - 1 ? '└──' : '├──'} ${t.title}`);
  const proven = project.examples.filter((e) => project.tickets.some((t) => t.exampleResults?.[e.id]?.state === 'passed')).length;
  const checks = [...new Set(done.flatMap((t) => (t.checks ?? []).filter((c) => c.ok).map((c) => c.name)))];
  const sensitive = done.filter((t) => t.sensitive);
  const open = [...(project.security?.findings ?? [])].filter((f) => f.severity === 'critical' || f.severity === 'high').length;
  const radius = open > 0 ? 'Serious' : sensitive.length > 0 ? 'Moderate' : 'Small';
  return [
    `Built with CodeHarness from an approved specification of ${project.examples.length} example(s).`,
    `## Summary\n\n\`\`\`text\n${project.name}\n${tree.join('\n') || '└── (no parts recorded)'}\n\`\`\``,
    `## Evidence\n\n- **Before:** this product did not exist; every acceptance test was written first and failed.\n  **After:** ${proven} of ${project.examples.length} approved example(s) are proven by a passing test${checks.length ? `, and these checks pass on a clean copy: ${checks.join(', ')}` : ''}.\n- Every ticket was reviewed against its specification by an agent that did not build it${done.some((t) => t.standards) ? `; ${done.filter((t) => t.standards).length} of ${done.length} also had a separate review of how the code is written` : ''}.\n- Testing: ${project.verification?.verdict ?? 'not recorded'}. Security audit and penetration test: ${project.security?.verdict ?? 'not recorded'}. Documentation followed step by step: ${project.documentation?.verdict ?? 'not recorded'}.`,
    `## Merge Danger\n\n**Door:** two-way\n\nThis adds a first version on a branch of its own. Reverting the merge removes it again; nothing is deployed, published or migrated by merging.\n\n**Blast Radius:** ${radius}\n\n${open > 0 ? `${open} serious security finding(s) are still open; read \`docs/security-report.md\` before merging.` : sensitive.length > 0 ? `${sensitive.length} ticket(s) touch login, permissions, payments or personal data: ${sensitive.map((t) => t.title).join('; ')}. Each had two independent reviewers.` : 'No part of it handles login, payments or personal data.'}`,
    `## What is in it\n\n${done.map((t) => `- ${t.title}`).join('\n') || '- (no tickets recorded)'}`,
    'The specification, the decision records and the reports are under `docs/`.',
  ].join('\n\n');
}

/** Push the finished project and open a pull request for it. Repeating it only pushes what is new. */
export function publishProject(id: string, repoInput: string): Promise<Project> {
  return exclusive(id, async () => {
    const project = mustLoad(id);
    if (project.status !== 'done') throw new Error('A project can be published once it is finished.');
    const repo = (project.publish?.repo ?? repoInput).trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
    if (!REPO.test(repo)) throw new Error('Write the repository as owner/name, for example my-account/my-product.');
    const ws = project.workspace;
    if (!(await gh(ws, 'auth', 'status')).ok) throw new Error('GitHub\'s command-line tool is not installed or not signed in on this computer. Install it from https://cli.github.com, run `gh auth login` in a terminal, then try again.');

    if (!(await gh(ws, 'repo', 'view', repo, '--json', 'name')).ok) must(await gh(ws, 'repo', 'create', repo, '--private'), `The repository ${repo} does not exist and could not be created.`);
    const url = `https://github.com/${repo}.git`;
    const branch = project.publish?.branch ?? `codeharness/${project.id}`;
    const base = project.publish?.base ?? 'main';

    // A pull request compares two branches that share a beginning. The very first commit of the
    // project becomes that beginning; everything built since is the pull request.
    const root = must(await git(ws, 'rev-list', '--max-parents=0', 'main'), 'The project folder has no history to publish.').split('\n')[0]!;
    const remoteBase = (await git(ws, 'ls-remote', url, `refs/heads/${base}`)).out.split(/\s/)[0];
    if (!remoteBase) must(await git(ws, 'push', url, `${root}:refs/heads/${base}`), `Could not push to ${repo}. Check that your GitHub sign-in may write to it.`);
    else if (!(await git(ws, 'merge-base', '--is-ancestor', remoteBase, 'main')).ok) throw new Error(`The repository ${repo} already contains other work on its "${base}" branch, so this project cannot be offered to it as a pull request. Use an empty repository, or a name that does not exist yet and will be created.`);
    must(await git(ws, 'push', url, `main:refs/heads/${branch}`), `Could not push to ${repo}.`);

    const publish: Publish = { ...project.publish, repo, branch, base, pushedSha: await shaOf(ws, 'main') };
    if (!publish.prNumber) {
      const bodyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'codeharness-pr-')), 'body.md');
      fs.writeFileSync(bodyFile, prBody(project));
      const made = await gh(ws, 'pr', 'create', '--repo', repo, '--base', base, '--head', branch, '--title', `${project.name}: first version`, '--body-file', bodyFile);
      fs.rmSync(path.dirname(bodyFile), { recursive: true, force: true });
      const link = /https:\/\/github\.com\/\S+\/pull\/(\d+)/.exec(must(made, 'The work was pushed, but the pull request could not be opened.'));
      if (!link) throw new Error(`The work was pushed, but GitHub did not say where the pull request is:\n\n${made.out.slice(-400)}`);
      Object.assign(publish, { prUrl: link[0], prNumber: Number(link[1]), state: 'open' });
    }
    project.publish = publish;
    persist(project);
    return project;
  });
}

interface Rollup {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  state?: string;
  detailsUrl?: string;
  targetUrl?: string;
}
const checkState = (c: Rollup): 'passed' | 'failed' | 'running' => {
  const v = (c.conclusion || c.state || '').toUpperCase();
  if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(v)) return 'passed';
  if (['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(v)) return 'failed';
  return 'running';
};

/** Turn what `gh pr view --json …` printed into the harness's picture of the pull request. Exported for tests. */
export function readPullRequest(json: string, me: string, previous: Publish): Publish {
  const d = JSON.parse(json) as { state?: string; url?: string; reviewDecision?: string; statusCheckRollup?: Rollup[]; reviews?: { id?: string; author?: { login?: string }; body?: string; state?: string; submittedAt?: string }[]; comments?: { id?: string; author?: { login?: string }; body?: string; createdAt?: string }[] };
  const checks = (d.statusCheckRollup ?? []).map((c) => ({ name: c.name ?? c.context ?? 'check', state: checkState(c), url: c.detailsUrl ?? c.targetUrl }));
  const said = [
    ...(d.comments ?? []).map((c) => ({ key: `comment:${c.id ?? c.createdAt}`, author: c.author?.login ?? 'unknown', body: c.body ?? '', at: c.createdAt ?? '' })),
    ...(d.reviews ?? []).filter((r) => (r.body ?? '').trim() !== '').map((r) => ({ key: `review:${r.id ?? r.submittedAt}`, author: r.author?.login ?? 'unknown', body: `${r.state === 'CHANGES_REQUESTED' ? '(changes requested) ' : ''}${r.body}`, at: r.submittedAt ?? '' })),
  ].map((c) => ({ ...c, body: c.body.slice(0, 4000), mine: me !== '' && c.author === me })).sort((a, b) => a.at.localeCompare(b.at));
  const next: Publish = { ...previous, checkedAt: new Date().toISOString(), state: d.state === 'MERGED' ? 'merged' : d.state === 'CLOSED' ? 'closed' : 'open', decision: d.reviewDecision || undefined, prUrl: d.url ?? previous.prUrl, checks, comments: said };

  // What would the harness do about it? Only failed checks and the owner's own words count.
  const handled = new Set(next.handled ?? []);
  const failed = checks.filter((c) => c.state === 'failed' && !handled.has(`check:${previous.pushedSha}:${c.name}`));
  const asked = said.filter((c) => c.mine && !handled.has(c.key));
  next.proposal = undefined;
  if (next.state === 'open' && (failed.length > 0 || asked.length > 0)) {
    const keys = [...failed.map((c) => `check:${previous.pushedSha}:${c.name}`), ...asked.map((c) => c.key)];
    next.proposal = {
      key: keys.join('|'),
      summary: [failed.length ? `${failed.length} automatic check(s) failed on GitHub: ${failed.map((c) => c.name).join(', ')}` : '', asked.length ? `you left ${asked.length} comment(s)` : ''].filter(Boolean).join('; '),
      problem: [
        failed.length ? `These automatic checks failed on GitHub:\n${failed.map((c) => `- ${c.name}${c.url ? ` (details: ${c.url})` : ''}`).join('\n')}` : '',
        asked.length ? `The product owner wrote on the pull request:\n${asked.map((c) => `<owner-comment>\n${c.body}\n</owner-comment>`).join('\n')}` : '',
      ].filter(Boolean).join('\n\n'),
    };
  }
  return next;
}

const note = (p: Publish, mode: 'observed' | 'done' | 'failed', text: string) => {
  p.log = [...(p.log ?? []), { at: new Date().toISOString(), mode, text }].slice(-20);
};

async function refresh(project: Project): Promise<Publish> {
  const p = project.publish;
  if (!p?.prNumber) throw new Error('This project has no pull request yet.');
  const me = (await gh(project.workspace, 'api', 'user', '--jq', '.login')).out.split('\n')[0]?.trim() ?? '';
  const view = must(await gh(project.workspace, 'pr', 'view', String(p.prNumber), '--repo', p.repo, '--json', 'state,url,reviewDecision,statusCheckRollup,reviews,comments'), 'GitHub could not be asked about the pull request.');
  project.publish = readPullRequest(view, /^[A-Za-z0-9-]+$/.test(me) ? me : '', p);
  return project.publish;
}

/** Look at the pull request now: its checks, its reviews and comments. */
export function checkPullRequest(id: string): Promise<Project> {
  return exclusive(id, async () => {
    const project = mustLoad(id);
    await refresh(project);
    persist(project);
    return project;
  });
}

async function fix(project: Project): Promise<void> {
  const p = project.publish!;
  const proposal = p.proposal;
  if (!proposal) throw new Error('There is nothing to fix on the pull request right now.');
  const ws = project.workspace;
  const before = await shaOf(ws, 'main');
  await runAgent(project, { role: dominantDiscipline(project), task: 'pr_fix', vars: { problem: proposal.problem } });
  const changed = await commitAll(ws, 'fix: problems shown by the pull request');
  p.handled = [...new Set([...(p.handled ?? []), ...proposal.key.split('|')])].slice(-200);
  p.proposal = undefined;
  if (!changed) {
    note(p, 'failed', `Looked at: ${proposal.summary}. The developer changed nothing, so nothing was pushed.`);
    return;
  }
  const v = await verify(project, 'HEAD');
  if (!v.ok) {
    // Never publish something the project's own checks reject: put the main version back as it was.
    await sh('git', ['reset', '--hard', before], ws);
    note(p, 'failed', `Tried to fix: ${proposal.summary}. The fix broke the project's own checks, so it was thrown away and nothing was pushed.`);
    throw new Error(`The fix broke the project's own checks, so it was thrown away:\n\n${describeFailures(v.results).slice(0, 1200)}`);
  }
  rememberVerified(project, await treeOf(ws, 'HEAD'));
  must(await git(ws, 'push', `https://github.com/${p.repo}.git`, `main:refs/heads/${p.branch}`), 'The fix passed the checks here but could not be pushed.');
  p.pushedSha = await shaOf(ws, 'main');
  note(p, 'done', `Fixed and pushed: ${proposal.summary}.`);
}

/** The owner pressed "fix this": have a developer deal with what the pull request shows, check it, and push it. */
export function fixPullRequest(id: string): Promise<Project> {
  return exclusive(id, async () => {
    const project = mustLoad(id);
    if (project.status !== 'done') throw new Error('The project is being worked on. Try again when it is finished.');
    try {
      await fix(project);
    } finally {
      persist(project);
    }
    return project;
  });
}

/** The owner does not want the current proposal acted on. */
export function dismissProposal(id: string): Promise<Project> {
  return exclusive(id, async () => {
    const project = mustLoad(id);
    const p = project.publish;
    if (p?.proposal) {
      p.handled = [...new Set([...(p.handled ?? []), ...p.proposal.key.split('|')])].slice(-200);
      p.proposal = undefined;
      persist(project);
    }
    return project;
  });
}

/**
 * The one place the harness starts work nobody asked for at that moment.
 * `off`: it does not look. `observe` (the default): it looks, and writes down
 * what it would do, and the owner decides. `auto`: it does it.
 */
export async function watchPullRequests(): Promise<void> {
  const mode = getSettings().prReaction ?? 'observe';
  if (mode === 'off') return;
  for (const listed of listProjects()) {
    if (listed.status !== 'done' || !listed.publish?.prNumber || listed.publish.state !== 'open' || busy.has(listed.id) || isAdvising(listed.id)) continue;
    await exclusive(listed.id, async () => {
      const project = mustLoad(listed.id);
      const seen = project.publish?.proposal?.key;
      try {
        const p = await refresh(project);
        if (p.proposal && p.proposal.key !== seen) {
          if (mode === 'auto') await fix(project);
          else note(p, 'observed', `Would fix now: ${p.proposal.summary}. Waiting for you to say so.`);
        }
      } catch (err) {
        if (project.publish) note(project.publish, 'failed', err instanceof Error ? err.message.split('\n')[0]! : String(err));
      }
      persist(project);
    }).catch(() => undefined);
  }
}

export function startPullRequestWatcher(everyMinutes = 10): void {
  setInterval(() => void watchPullRequests().catch(() => undefined), everyMinutes * 60_000).unref();
}
