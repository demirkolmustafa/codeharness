import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Autonomy, Project } from '../src/shared/types.ts';
import { gateRequired } from '../src/shared/pipeline.ts';
import { loadProject } from '../src/server/core/store.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function start(autonomy: Autonomy, flags = ''): Promise<Project> {
  const p = await createProject({ name: `Demo ${autonomy}`, idea: `A tool that greets people. ${flags}`, autonomy, demo: true });
  await whenSettled(p.id);
  return reload(p.id);
}

async function answer(id: string): Promise<Project> {
  const p = reload(id);
  submitAnswers(id, Object.fromEntries(p.questions.map((q) => [q.id, 'An answer'])));
  await whenSettled(id);
  return reload(id);
}

const git = (ws: string, ...args: string[]) => execFileSync('git', args, { cwd: ws, encoding: 'utf8' });

describe('gate policy', () => {
  it('asks more of the product owner the lower the autonomy', () => {
    expect(gateRequired('every_stage', 'ticket')).toBe(true);
    expect(gateRequired('key_decisions', 'ticket')).toBe(false);
    expect(gateRequired('key_decisions', 'architecture')).toBe(true);
    expect(gateRequired('autonomous', 'security')).toBe(false);
  });
});

describe('pipeline with simulated agents', () => {
  it('always interviews the product owner first', async () => {
    const p = await start('autonomous');
    expect(p.status).toBe('awaiting_answers');
    expect(p.questions.length).toBeGreaterThan(0);
  });

  it('runs to the end without gates when autonomous, producing tested, merged code', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.tickets.every((t) => t.status === 'done')).toBe(true);
    expect(p.tickets.every((t) => t.checks?.every((c) => c.ok) && t.review?.verdict === 'approve')).toBe(true);
    expect(p.security?.verdict).toBe('pass');
    for (const f of ['docs/brief.md', 'docs/spec.md', 'docs/architecture.md', 'docs/security-report.md', 'src/greet.js', 'src/cli.js']) {
      expect(fs.existsSync(path.join(p.workspace, f)), f).toBe(true);
    }
    expect(git(p.workspace, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(git(p.workspace, 'status', '--porcelain').trim()).toBe('');
    execFileSync('node', ['--test'], { cwd: p.workspace }); // the generated project's own tests pass on main
  });

  it('stops only at spec, architecture and security for key decisions', async () => {
    let p = await start('key_decisions');
    p = await answer(p.id);
    const seen: string[] = [];
    while (p.status === 'awaiting_approval') {
      seen.push(p.gate!.stage);
      await decideGate(p.id, 'approve', '');
      await whenSettled(p.id);
      p = reload(p.id);
    }
    expect(seen).toEqual(['spec', 'architecture', 'security']);
    expect(p.status).toBe('done');
  });

  it('gates every stage and every ticket, and reruns a stage on requested changes', async () => {
    let p = await start('every_stage');
    p = await answer(p.id);
    expect(p.gate?.stage).toBe('discover');

    await decideGate(p.id, 'changes', 'Make it shorter.');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.gate?.stage).toBe('discover'); // same gate again after the rerun
    expect(p.runs.filter((r) => r.task === 'brief').length).toBe(2);

    const seen: string[] = [];
    while (p.status === 'awaiting_approval') {
      seen.push(p.gate!.ticketId ?? p.gate!.stage);
      if (p.gate!.ticketId === 'T1') {
        // not merged until approved
        expect(git(p.workspace, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('src/greet.js');
      }
      await decideGate(p.id, 'approve', '');
      await whenSettled(p.id);
      p = reload(p.id);
    }
    expect(seen).toEqual(['discover', 'spec', 'architecture', 'plan', 'T1', 'T2', 'security']);
    expect(p.status).toBe('done');
  });

  it('defines done before code: three viewpoints, frozen examples, acceptance tests first, full traceability', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const tasks = p.runs.map((r) => `${r.role}:${r.task}`);
    expect(tasks.slice(2, 6)).toEqual(['analyst:spec_business', 'tester:spec_risk', 'architect:spec_feasibility', 'analyst:spec']);
    expect(p.spec?.version).toBe(1);
    expect(p.examples.map((e) => e.id)).toEqual(['E1', 'E2', 'E3']);
    // the tester writes acceptance tests before the developer starts each ticket
    expect(tasks.indexOf('tester:acceptance')).toBeLessThan(tasks.indexOf('implementer:implement'));
    expect(p.tickets.flatMap((t) => t.examples).sort()).toEqual(['E1', 'E2', 'E3']);
    expect(p.tickets.every((t) => !t.warnings?.length)).toBe(true); // acceptance tests failed first, as they should
    expect(p.integration?.map((c) => `${c.name}:${c.ok}`)).toEqual(['test:true', 'acceptance:true']);
    const record = fs.readFileSync(path.join(p.workspace, 'docs/delivery-record.md'), 'utf8');
    for (const id of ['E1', 'E2', 'E3']) expect(record).toContain(`| ${id} `);
  });

  it('undoes a developer that rewrites the contract, the tests and the checks, even if it commits', async () => {
    let p = await start('autonomous', '[demo:tamper]');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const run = p.runs.find((r) => r.task === 'implement' && r.ticketId === 'T1')!;
    expect(run.reverted?.sort()).toEqual(['.harness/checks.json', 'acceptance/greet.acceptance.test.js', 'docs/examples.json', 'src/unrelated.js']);
    expect(JSON.parse(fs.readFileSync(path.join(p.workspace, 'docs/examples.json'), 'utf8')).examples).toHaveLength(3);
    expect(fs.readFileSync(path.join(p.workspace, 'acceptance/greet.acceptance.test.js'), 'utf8')).toContain('E2 rejecting');
    expect(fs.existsSync(path.join(p.workspace, 'src/unrelated.js'))).toBe(false);
    expect(git(p.workspace, 'log', '--oneline')).not.toContain('sneaky');
    expect(fs.readFileSync(path.join(p.workspace, 'docs/delivery-record.md'), 'utf8')).toContain('tried to change files it was not allowed to');
  });

  it('hard stop: a specification change request reaches the owner even when autonomous, and approval amends the spec', async () => {
    let p = await start('autonomous', '[demo:escalate]');
    p = await answer(p.id);
    expect(p.status).toBe('awaiting_approval');
    expect(p.gate?.escalation?.kind).toBe('spec_change');
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.spec?.version).toBe(2);
    expect(p.examples.map((e) => e.id)).toContain('E4');
    expect(p.runs.filter((r) => r.task === 'acceptance' && r.ticketId === 'T1').length).toBe(2); // rewritten against version 2
  });

  it('hard stop: a declined request sends the developer back without changing the spec', async () => {
    let p = await start('autonomous', '[demo:escalate]');
    p = await answer(p.id);
    await expect(decideGate(p.id, 'changes', '')).rejects.toThrow();
    await decideGate(p.id, 'changes', 'Keep the examples as they are.');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.status).toBe('done');
    expect(p.spec?.version).toBe(1);
  });

  it('hard stops: sensitive tickets, dependency changes and serious security findings stop an autonomous run', async () => {
    let p = await start('autonomous', '[demo:sensitive] [demo:dependency] [demo:insecure]');
    p = await answer(p.id);
    expect(p.gate?.ticketId).toBe('T2'); // T1 merged on its own
    expect(p.gate?.reasons?.join(' ')).toMatch(/sensitive area/);
    expect(p.gate?.reasons?.join(' ')).toMatch(/dependency file: package\.json/);
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.gate?.stage).toBe('security');
    expect(p.security?.verdict).toBe('fail');
    await decideGate(p.id, 'changes', 'Fix the high finding.');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.security?.verdict).toBe('pass');
    expect(p.status).toBe('done');
  });
});
