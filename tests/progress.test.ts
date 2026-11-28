import { describe, expect, it } from 'vitest';
import { computeProgress } from '../src/shared/progress.ts';
import type { Project, Ticket } from '../src/shared/types.ts';

const ticket = (id: string, module: string, status: Ticket['status'], examples: string[], acceptance?: boolean): Ticket => ({
  id, title: id, description: '', acceptance: [], dependsOn: [], module, examples, allowedPaths: ['src/'], sensitive: false, discipline: 'backend', status, attempts: status === 'blocked' ? 3 : 1,
  checks: acceptance === undefined ? undefined : [{ name: 'acceptance', command: 'x', ok: acceptance, output: '' }],
});
const ex = (id: string) => ({ id, story: 'S1', title: id, given: 'g', when: 'w', then: 't' });

describe('progress', () => {
  it('counts work by package and verifies examples only from recorded results', () => {
    const project = {
      stage: 'build', runs: [], examples: ['E1', 'E2', 'E3', 'E4', 'E5'].map(ex),
      tickets: [
        ticket('T1', 'billing', 'done', ['E1'], true),
        ticket('T2', 'billing', 'blocked', ['E2'], false),
        ticket('T3', 'billing', 'todo', ['E3']),
        ticket('T4', 'login', 'awaiting_approval', ['E4'], true), // checks pass but not merged yet
        ticket('T5', 'reports', 'done', [], true),
      ],
    } as unknown as Project;
    const p = computeProgress(project);
    expect(p.definitions.map((d) => d.done)).toEqual([true, true, true, true]);
    expect(p.tickets).toEqual({ total: 5, done: 2, active: 1, blocked: 1, todo: 1 });
    expect(p.packages.map((k) => `${k.name}:${k.status}:${k.done}/${k.total}`)).toEqual(['billing:in_progress:1/3', 'login:in_progress:0/1', 'reports:completed:1/1']);
    expect(p.examples.states).toEqual({ E1: 'passed', E2: 'failed', E3: 'not_verified', E4: 'not_verified', E5: 'not_verified' });
    expect(p.examples).toMatchObject({ total: 5, passed: 1, failed: 1, notVerified: 3 });
    expect(p.effort.reworkedTickets).toBe(1);
  });

  it('shows nothing as done before the work is planned', () => {
    const p = computeProgress({ stage: 'spec', runs: [], examples: [], tickets: [] } as unknown as Project);
    expect(p.definitions.map((d) => d.done)).toEqual([true, false, false, false]);
    expect(p.packages).toEqual([]);
  });
});
