import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { agentEnv, checkEnv } from '../src/server/agents/env.ts';
import { isStillRunning, runProcess } from '../src/server/agents/process.ts';
import { journal, loadProject, readJournal, saveProject, unfinished } from '../src/server/core/store.ts';
import { createProject, recoverInterrupted, retry, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
const git = (ws: string, ...args: string[]) => execFileSync('git', args, { cwd: ws, encoding: 'utf8' });

async function finished(flags = ''): Promise<Project> {
  const c = await createProject({ name: `Recovery ${flags}`, idea: `x ${flags}`, autonomy: 'autonomous', demo: true });
  await whenSettled(c.id);
  let p = reload(c.id);
  while (p.status === 'awaiting_answers') {
    submitAnswers(c.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'A'])));
    await whenSettled(c.id);
    p = reload(c.id);
  }
  return p;
}

describe('keeping unrelated credentials away from agents and tests', () => {
  const env = { PATH: '/bin', HOME: '/h', AWS_SECRET_ACCESS_KEY: 'a', GITHUB_TOKEN: 'g', SSH_AUTH_SOCK: '/s', DATABASE_URL: 'd', PROD_DATABASE_URL: 'p', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'o', MY_APP_SECRET: 's', EDITOR: 'vi' };

  it('withholds infrastructure credentials from an agent but leaves the tool its own sign-in', () => {
    const a = agentEnv('claude', env, true);
    expect(a.withheld).toEqual(['ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'DATABASE_URL', 'GITHUB_TOKEN', 'PROD_DATABASE_URL', 'SSH_AUTH_SOCK']);
    expect(agentEnv('claude', env, false).withheld).toEqual(['ANTHROPIC_API_KEY']); // even with the other shielding off
    expect(agentEnv('claude', env, true, ['ANTHROPIC_API_KEY']).env.ANTHROPIC_API_KEY).toBe('k'); // unless the owner passes it through on purpose
    expect(agentEnv('codex', env, false).env.ANTHROPIC_API_KEY).toBe('k');
    expect(a.withheld).toContain('ANTHROPIC_API_KEY'); // a key from the terminal would switch Claude from the subscription to pay-per-use
    expect(a.env).toMatchObject({ PATH: '/bin', OPENAI_API_KEY: 'o', EDITOR: 'vi' });
    expect(a.env.GITHUB_TOKEN).toBeUndefined();
  });

  it('keeps cloud credentials only for a tool that is set up to sign in with them', () => {
    expect(agentEnv('claude', { ...env, CLAUDE_CODE_USE_BEDROCK: '1' }, true).env.AWS_SECRET_ACCESS_KEY).toBe('a');
    expect(agentEnv('codex', { ...env, CLAUDE_CODE_USE_BEDROCK: '1' }, true).env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it('gives a project\'s own test commands no credentials at all, unless the owner passes one through', () => {
    const c = checkEnv(env, true);
    expect(Object.keys(c.env).sort()).toEqual(['EDITOR', 'HOME', 'PATH']);
    expect(checkEnv(env, true, ['MY_APP_SECRET']).env.MY_APP_SECRET).toBe('s');
    expect(checkEnv(env, false).withheld).toEqual([]);
  });

  it('actually runs agents without them', async () => {
    process.env.GITHUB_TOKEN = 'should-not-reach-the-agent';
    try {
      const p = await finished('[env]');
      const { readRunLog } = await import('../src/server/core/store.ts');
      expect(readRunLog(p.id, p.runs[0]!.id)).toMatch(/Withheld \d+ unrelated credential variable\(s\) from this agent:.*GITHUB_TOKEN/);
    } finally {
      delete process.env.GITHUB_TOKEN;
    }
  });
});

describe('recovering from an interruption by looking at what really happened', () => {
  it('journals every agent run and merge as an intent followed by a result', async () => {
    const p = await finished('[journal]');
    const entries = readJournal(p.id);
    expect(entries.filter((e) => e.action === 'agent_run' && e.phase === 'intent').length).toBe(p.runs.length);
    expect(entries.filter((e) => e.action === 'merge').map((e) => `${e.ticket}:${e.phase}`)).toEqual(['T1:intent', 'T1:result', 'T2:intent', 'T2:result']);
    expect(unfinished(p.id)).toEqual([]);
  });

  it('stops an agent that was left running without supervision', async () => {
    let pid = 0;
    const orphan = runProcess('sleep', ['60'], { cwd: process.cwd(), timeoutMs: 120_000, onStart: (n) => { pid = n; } });
    await new Promise((r) => setTimeout(r, 200));
    expect(isStillRunning(pid, 'sleep')).toBe(true);
    expect(isStillRunning(pid, 'some-other-program')).toBe(false); // a reused process id is not mistaken for our agent

    const p = await finished('[orphan]');
    p.status = 'running';
    p.runs.push({ id: 'rorphan', role: 'backend', task: 'implement', agent: 'mock', startedAt: new Date().toISOString(), status: 'running', pid, command: '/usr/bin/sleep' });
    saveProject(p);
    await recoverInterrupted([reload(p.id)]);
    const result = await orphan;
    expect(result.exitCode).not.toBe(0);
    expect(isStillRunning(pid, 'sleep')).toBe(false);
    const after = reload(p.id);
    expect(after.status).toBe('failed');
    expect(after.error).toMatch(/still running without supervision and was stopped/);
    expect(after.runs.at(-1)!.status).toBe('error');
  });

  it('asks git whether an interrupted merge happened, instead of guessing', async () => {
    const p = await finished('[merge]');
    const t2 = p.tickets.find((t) => t.id === 'T2')!;
    // As if the harness died between merging T2 and writing that down.
    t2.status = 'in_progress';
    p.status = 'running';
    saveProject(p);
    journal(p.id, { id: 'merge-T2-crash', phase: 'intent', action: 'merge', ticket: 'T2', candidate: t2.evidence!.candidateSha });
    // And a merge that was announced but never happened.
    git(p.workspace, 'checkout', '-q', '-b', 'side');
    git(p.workspace, 'commit', '-q', '--allow-empty', '-m', 'never merged');
    const never = git(p.workspace, 'rev-parse', 'HEAD').trim();
    git(p.workspace, 'checkout', '-q', 'main');
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    t1.status = 'in_progress';
    saveProject(p);
    journal(p.id, { id: 'merge-T1-crash', phase: 'intent', action: 'merge', ticket: 'T1', candidate: never });

    await recoverInterrupted([reload(p.id)]);
    const after = reload(p.id);
    expect(after.tickets.find((t) => t.id === 'T2')!.status).toBe('done');
    expect(after.error).toMatch(/Ticket T2 had in fact been merged/);
    expect(after.tickets.find((t) => t.id === 'T1')!.status).toBe('in_progress'); // not merged, so it is left for the retry
    expect(unfinished(p.id)).toEqual([]); // both are now accounted for
    expect(retry).toBeTypeOf('function');
  });
});
