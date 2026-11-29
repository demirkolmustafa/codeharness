import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function run(flags: string, stopAt?: RegExp): Promise<Project> {
  const created = await createProject({ name: 'Process', idea: `A tool that greets people. ${flags}`, autonomy: stopAt ? 'every_stage' : 'autonomous', demo: true });
  let p = reload(created.id);
  for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
    await whenSettled(p.id);
    p = reload(p.id);
    if (stopAt && p.status === 'awaiting_approval' && stopAt.test(p.gate!.title)) return p;
    if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}

describe('imagining the project failed, before building', () => {
  it('has the advisor name the likely causes once the plan exists, and shows them with the plan', async () => {
    const p = await run('', /^Ticket plan/);
    expect(p.premortem!.risks).toEqual([{ title: 'The second ticket waits on the first', why: 'T2 cannot be built until T1 is merged.', likelihood: 'likely', harm: 'The build is as slow as its longest chain.', fix: 'Agree the shape of the greeting first so both can start.', where: 'T2' }]);
    expect(p.gate!.summary).toMatch(/### What could go wrong[\s\S]*\*\*The second ticket waits on the first\*\* \(likely, T2\)[\s\S]*What to do now: Agree the shape of the greeting first/);
    expect(p.runs.filter((r) => r.task === 'premortem').map((r) => r.role)).toEqual(['advisor']);
    expect(p.runs.some((r) => r.task === 'implement')).toBe(false); // nothing is built yet
  });

  it('says nothing in the approval when no risk is found', async () => {
    const p = await run('[demo:norisks]', /^Ticket plan/);
    expect(p.premortem!.risks).toEqual([]);
    expect(p.gate!.summary).not.toMatch(/What could go wrong/);
  });
});

describe('saying what success means, then checking', () => {
  it('records the owner\'s signs of success with the specification, tied only to examples that exist', async () => {
    const p = await run('', /^Ticket plan/);
    expect(p.outcomes!.map((o) => [o.id, o.statement, o.examples])).toEqual([
      ['O1', 'A person gets their greeting straight away', ['E1']], // E99 does not exist, so it is dropped
      ['O2', 'It feels friendly', []],
    ]);
  });

  it('reports against each one at the end, and says "not known" where no test can tell', async () => {
    const p = await run('');
    expect(p.status).toBe('done');
    expect(p.retrospective!.outcomes).toEqual([
      { statement: 'A person gets their greeting straight away', met: 'yes', evidence: 'The test for E1 passes.' },
      { statement: 'It feels friendly', met: 'unknown', evidence: 'Only you can judge this.' },
    ]);
    const written = fs.readFileSync(path.join(p.workspace, 'docs/retrospective.md'), 'utf8');
    expect(written).toMatch(/## Against what success was said to mean\n\n- \*\*Met:\*\* A person gets their greeting straight away[\s\S]*- \*\*Not known:\*\* It feels friendly/);
  });
});
