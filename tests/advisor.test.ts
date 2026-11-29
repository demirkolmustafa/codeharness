import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { actOnAdvice, askAdvisor, availableActions, situation, whenAdvised } from '../src/server/engine/advisor.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

async function atFirstApproval(): Promise<Project> {
  let p = await createProject({ name: 'Greeter', idea: 'A greeting tool.', autonomy: 'every_stage', demo: true });
  await whenSettled(p.id);
  for (let i = 0; i < 6 && loadProject(p.id)!.status === 'awaiting_answers'; i++) {
    p = loadProject(p.id)!;
    await submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'yes'])), false);
    await whenSettled(p.id);
  }
  return loadProject(p.id)!;
}
async function approveUntil(id: string, title: RegExp): Promise<Project> {
  for (let i = 0; i < 30; i++) {
    const p = loadProject(id)!;
    if (p.status === 'awaiting_answers') {
      await submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'yes'])), false);
      await whenSettled(id);
      continue;
    }
    if (p.status !== 'awaiting_approval' || title.test(p.gate!.title)) return p;
    await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
    await whenSettled(id);
  }
  return loadProject(id)!;
}

describe('the advisor', () => {
  it('answers in the conversation, offers only what is possible now, and changes nothing until an option is pressed', async () => {
    let p = await atFirstApproval();
    expect(availableActions(p)).toEqual(['approve', 'decline', 'none']);
    expect(situation(p)).toMatch(/What is waiting for the owner[\s\S]*Product brief[\s\S]*Available actions for your options:\n- `approve`/);
    const stage = p.stage;

    askAdvisor(p.id, 'What should I do here?');
    expect(() => askAdvisor(p.id, 'And another thing')).toThrow(/still writing/);
    await expect(decideGate(p.id, 'approve', '')).rejects.toThrow(/advisor is still writing/); // its copy of the project must not be overtaken
    await whenAdvised(p.id);
    p = loadProject(p.id)!;
    expect(p.stage).toBe(stage);
    expect(p.status).toBe('awaiting_approval');
    expect(p.advisor!.map((m) => m.from)).toEqual(['owner', 'advisor']);
    const advice = p.advisor![1]!;
    expect(advice.text).toMatch(/What I recommend/);
    // The simulated advisor offers four actions; two are impossible at this point and become advice without a button.
    expect(advice.options!.map((o) => o.action)).toEqual(['approve', 'none', 'none', 'decline']);
    expect(p.runs.at(-1)).toMatchObject({ role: 'advisor', task: 'advise', status: 'ok' });
    expect(p.runs.at(-1)!.reverted ?? []).toEqual([]);

    await expect(actOnAdvice(p.id, advice.id, 1)).rejects.toThrow(/no action/);
    await actOnAdvice(p.id, advice.id, 0);
    await whenSettled(p.id);
    p = loadProject(p.id)!;
    expect(p.stage).not.toBe(stage);
    expect(p.advisor![1]!.chosen).toBe(0);
    await expect(actOnAdvice(p.id, advice.id, 3)).rejects.toThrow(/already carried out/);
  });

  it('refuses to act on advice written for a state that has passed', async () => {
    let p = await atFirstApproval();
    askAdvisor(p.id, 'Options?');
    await whenAdvised(p.id);
    const advice = loadProject(p.id)!.advisor!.at(-1)!;
    await decideGate(p.id, 'approve', ''); // the owner decides in the normal box instead
    await whenSettled(p.id);
    p = loadProject(p.id)!;
    await expect(actOnAdvice(p.id, advice.id, 0)).rejects.toThrow(/moved on/);
    expect(p.advisor).toHaveLength(2); // the conversation survives the team's own work
  });

  it('can have the specification changed through the safe path, but only on the owner\'s click', async () => {
    let p = await atFirstApproval();
    p = await approveUntil(p.id, /^Ticket T1/);
    expect(p.gate!.title).toMatch(/^Ticket T1/);
    expect(availableActions(p)).toEqual(['approve', 'decline', 'rewrite_tests', 'spec_change', 'none']);
    expect(situation(p)).toMatch(/Ticket T1 in detail[\s\S]*branch `ticket\/t1`/);
    askAdvisor(p.id, 'The examples seem to miss something.');
    await whenAdvised(p.id);
    p = loadProject(p.id)!;
    const advice = p.advisor!.at(-1)!;
    expect(advice.options![2]).toMatchObject({ action: 'spec_change' });
    expect(p.spec!.version).toBe(1);
    await actOnAdvice(p.id, advice.id, 2);
    await whenSettled(p.id);
    p = loadProject(p.id)!;
    expect(p.error).toBeUndefined();
    expect(p.spec!.version).toBe(2);
    expect(p.runs.some((r) => r.task === 'spec_amend')).toBe(true);
    expect(p.runs.filter((r) => r.task === 'acceptance' && r.ticketId === 'T1').length).toBe(2); // the tests were rewritten against the new version
  });
});
