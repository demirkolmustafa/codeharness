import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Autonomy, Project } from '../src/shared/types.ts';
import { gateRequired } from '../src/shared/pipeline.ts';
import { loadProject } from '../src/server/core/store.ts';
import { createProject, decideGate, explainGate, ticketGateSummary, ensureBaseline, retry, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function start(autonomy: Autonomy, flags = ''): Promise<Project> {
  const p = await createProject({ name: `Demo ${autonomy}`, idea: `A tool that greets people. ${flags}`, autonomy, demo: true });
  await whenSettled(p.id);
  return reload(p.id);
}

/** Answer every round of questions, at both stages, until the team stops asking. */
async function answer(id: string): Promise<Project> {
  let p = reload(id);
  while (p.status === 'awaiting_answers') {
    submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    await whenSettled(id);
    p = reload(id);
  }
  return p;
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
    expect(seen).toEqual(['ideas', 'architecture', 'security']); // 'ideas' is where the specification is approved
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
      p = await answer(p.id); // the specification stage asks its own questions after the brief is approved
    }
    expect(seen).toEqual(['discover', 'ideas', 'architecture', 'plan', 'T1', 'T2', 'verify', 'security', 'document']);
    expect(p.status).toBe('done');
  });

  it('defines done before code: three viewpoints, frozen examples, acceptance tests first, full traceability', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const tasks = p.runs.map((r) => `${r.role}:${r.task}`);
    const first = tasks.indexOf('analyst:spec_business');
    expect(tasks.slice(first, first + 6)).toEqual(['analyst:spec_business', 'tester:spec_risk', 'architect:spec_feasibility', 'analyst:spec_questions', 'analyst:spec_questions', 'analyst:spec']);
    expect(p.spec?.version).toBe(1);
    expect(p.examples.map((e) => e.id)).toEqual(['E1', 'E2', 'E3']);
    // the tester writes acceptance tests before the developer starts each ticket
    expect(tasks.indexOf('tester:acceptance')).toBeLessThan(tasks.indexOf('backend:implement'));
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

  it('approving a request for more files grants exactly the safe ones, so the next attempt is not undone', async () => {
    let p = await start('autonomous', '[demo:morefiles]');
    p = await answer(p.id);
    expect(p.gate?.escalation?.kind).toBe('blocked');
    expect(p.gate?.escalation?.paths).toEqual(['shared/']); // a path outside the project is dropped on reading
    expect(p.gate?.summary).toMatch(/### If you approve[\s\S]*lets the developer change.*shared\//);
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.tickets.find((t) => t.id === 'T1')!.allowedPaths).toContain('shared/');
    expect(p.runs.some((r) => r.ticketId === 'T1' && (r.reverted ?? []).includes('shared/helper.js'))).toBe(false);
  });

  it('a developer can ask the owner for information: the answer is required, passed on and kept for later tickets', async () => {
    let p = await start('autonomous', '[demo:ask]');
    p = await answer(p.id);
    expect(p.gate?.escalation?.kind).toBe('question');
    expect(p.gate?.title).toMatch(/needs information from you/);
    expect(p.gate?.escalation?.questions).toHaveLength(2);
    expect(p.gate?.summary).toMatch(/^### What the developer needs from you\n\n- I need to know how the greeting should end\./);
    await expect(decideGate(p.id, 'approve', '  ')).rejects.toThrow(/answer/);
    await decideGate(p.id, 'approve', 'Which punctuation mark ends the greeting?\n!');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.ownerAnswers).toEqual([{ ticketId: 'T1', asked: 'I need to know how the greeting should end.', answer: 'Which punctuation mark ends the greeting?\n!' }]);
    expect(p.runs.filter((r) => r.ticketId === 'T1' && ['implement', 'fix'].includes(r.task)).length).toBe(2); // asked once, then built
  });

  it('a ticket approval is laid out as headlines and short points, product first', () => {
    const base = { id: 'T9', title: 't', description: '', acceptance: [], dependsOn: [], examples: ['E1'], allowedPaths: [], sensitive: false, discipline: 'backend' as const, status: 'todo' as const, attempts: 1 };
    const checks = [{ name: 'test', command: 'x', ok: true, output: '' }, { name: 'acceptance', command: 'y', ok: true, output: '' }];
    const text = ticketGateSummary({ ...base, checks, exampleResults: { E1: { state: 'passed' } }, review: { verdict: 'approve', summary: 'Long technical text.', findings: [{ severity: 'minor', summary: 'x' }], forOwner: { adds: ['Posts are marked.'], checked: ['A wrong key is reported.'], toKnow: ['Each check costs money.'] } } } as never, 'abcdef1234567890');
    expect(text.split('\n').filter((l) => l.startsWith('### '))).toEqual(['### What this adds to the product', '### How it was checked', '### Worth knowing', '### What your approval does']);
    expect(text).toContain('- Posts are marked.');
    expect(text).toContain('All 2 automatic checks passed');
    expect(text).toContain('1 of the 1 approved example(s)');
    expect(text).toContain('1 small remark(s)');
    expect(text).not.toContain('Long technical text');
    expect(text).toContain('`abcdef12`');
    // An older review without the owner's version is at least broken into points.
    const old = ticketGateSummary({ ...base, examples: [], review: { verdict: 'approve', summary: 'First thing. Second thing happens here. Third.', findings: [] } } as never, 'abcdef1234567890');
    expect(old).toContain('### What the reviewer says\n\n- First thing.\n- Second thing happens here.\n- Third.');
    expect(old).not.toContain('Worth knowing');
  });

  it('explains an approval in simpler words on request, without deciding anything', async () => {
    let p = await start('every_stage');
    p = await answer(p.id);
    expect(p.status).toBe('awaiting_approval');
    const before = { stage: p.stage, title: p.gate!.title, summary: p.gate!.summary };
    p = await explainGate(p.id);
    expect(p.gate!.simple!.explanation).toMatch(/What is being asked of you/);
    expect({ stage: p.stage, title: p.gate!.title, summary: p.gate!.summary }).toEqual(before);
    expect(p.status).toBe('awaiting_approval');
    expect(reload(p.id).gate!.simple!.terms).toHaveLength(1);
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    expect(reload(p.id).gate?.simple).toBeUndefined(); // the next approval starts without one
  });

  it('a wrong acceptance test is rewritten by the QA engineer on the owner\'s say-so, never by the developer', async () => {
    let p = await start('autonomous', '[demo:badtest]');
    p = await answer(p.id);
    expect(p.gate?.escalation?.kind).toBe('test_wrong');
    expect(p.gate?.title).toMatch(/says an acceptance test is wrong/);
    expect(p.gate?.summary).toMatch(/The QA engineer, not the developer, writes this ticket's tests again/);
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.spec?.version).toBe(1); // the specification was not touched
    expect(p.runs.filter((r) => r.task === 'acceptance' && r.ticketId === 'T1').map((r) => r.role)).toEqual(['tester', 'tester']);
    expect(p.tickets.find((t) => t.id === 'T1')!.testProblem).toBeUndefined();
  });

  it('a stuck ticket is diagnosed before the owner is disturbed, and a wrong test becomes one clear question', async () => {
    let p = await start('autonomous', '[demo:stuck] [demo:diagnose-test]');
    p = await answer(p.id);
    expect(p.status).toBe('awaiting_approval'); // not "blocked"
    expect(p.gate?.escalation?.kind).toBe('test_wrong');
    expect(p.gate?.title).toMatch(/an independent check of this stuck ticket says an acceptance test is wrong/);
    const t = p.tickets.find((x) => x.id === p.gate!.ticketId)!;
    expect(t.diagnosis).toMatchObject({ cause: 'test' });
    expect(p.lessons!.map((l) => l.text)).toEqual(['Compare pictures only when both were taken under the same conditions.']);
    expect(p.runs.filter((r) => r.task === 'diagnose').map((r) => [r.role, r.label ?? ''])).toEqual([['advisor', ''], ['reviewer', 'second opinion']]); // a second model agreed before the owner was asked
    // The owner agrees; the QA engineer rewrites. If it gets stuck again, it is not diagnosed a second time, and the finding is in the message.
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.runs.filter((r) => r.task === 'diagnose')).toHaveLength(2); // not diagnosed again
    expect(p.runs.filter((r) => r.task === 'acceptance' && r.ticketId === t.id)).toHaveLength(2);
    if (p.status === 'failed') expect(p.error).toMatch(/An independent check of the stuck ticket found \(kind of cause: test\)/);
  });

  it('asks the owner before building for what only they know, and notes what cannot run where developers work', async () => {
    let p = await start('autonomous', '[demo:preflight] [demo:sandboxed]');
    p = await answer(p.id); // answers every round of questions, including the one before the build
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const asked = p.questions.filter((q) => q.stage === 'build');
    expect(asked.map((q) => q.title)).toEqual(['Greeting language']);
    expect(p.ownerAnswers).toEqual([{ ticketId: 'the start of the build', asked: 'Which language should the greeting be in?', answer: asked[0]!.answer }]);
    // Nothing was built before the owner had answered.
    const order = p.runs.map((r) => r.task);
    expect(order.indexOf('preflight')).toBeLessThan(order.indexOf('acceptance'));
    expect(order.indexOf('env_check')).toBeLessThan(order.indexOf('acceptance'));
    expect(p.environment!.problems).toEqual([{ command: 'npm run acceptance', reason: 'This environment may not start a browser.', kind: 'sandbox' }]);
    expect(p.runs.filter((r) => r.task === 'preflight' || r.task === 'env_check').map((r) => r.task)).toEqual(['preflight', 'env_check']); // each once
  });

  it('a sensitive ticket is reviewed twice, and a product that is not ready for real use stops for the owner', async () => {
    let p = await start('autonomous', '[demo:sensitive] [demo:notready]');
    p = await answer(p.id);
    expect(p.gate?.ticketId).toBe('T2'); // the sensitive ticket always stops
    const reviews = p.runs.filter((r) => r.task === 'review');
    expect(reviews.filter((r) => r.ticketId === 'T1').map((r) => r.role)).toEqual(['reviewer']);
    expect(reviews.filter((r) => r.ticketId === 'T2').map((r) => [r.role, r.label])).toEqual([['reviewer', undefined], ['security', 'second review']]);
    expect(p.tickets.find((t) => t.id === 'T2')!.secondReview?.verdict).toBe('approve');
    expect(p.gate?.summary).toMatch(/another independent reviewer checked it as well/);
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.gate?.stage).toBe('security');
    expect(p.security?.verdict).toBe('pass');
    expect(p.readiness).toMatchObject({ verdict: 'not_ready' });
    expect(p.gate?.reasons).toEqual(['The readiness check found something that would stop or hurt real users.']);
    expect(p.gate?.summary).toMatch(/### Ready for real use\?[\s\S]*1 blocker[\s\S]*A wrong name ends the tool with no message/);
    expect(p.gate?.artifacts).toContain('docs/readiness-report.md');
    await decideGate(p.id, 'changes', 'Print what was wrong.');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.readiness?.verdict).toBe('ready');
    expect(p.status).toBe('done');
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

  it('interviews in rounds until nothing is left to ask, at discovery and again at the specification', async () => {
    let p = await start('autonomous');
    expect(p.questions.map((q) => `${q.stage}${q.round}`)).toEqual(['discover1', 'discover1', 'discover1']);

    submitAnswers(p.id, Object.fromEntries(p.questions.map((q) => [q.id, 'First answer'])));
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.status).toBe('awaiting_answers'); // a follow-up round, not a brief with open questions
    const followUp = p.questions.filter((q) => q.answer === undefined);
    expect(followUp.map((q) => `${q.stage}${q.round}`)).toEqual(['discover2']);
    expect(new Set(p.questions.map((q) => q.id)).size).toBe(p.questions.length); // ids stay unique across rounds

    submitAnswers(p.id, { [followUp[0]!.id]: 'Casual' });
    await whenSettled(p.id);
    p = reload(p.id);
    // discovery ended because the analyst returned no more questions; the spec stage then asks its own
    expect(p.clarify.discoverDone).toBe(true);
    expect(p.status).toBe('awaiting_answers');
    const specQs = p.questions.filter((q) => q.answer === undefined);
    expect(specQs.map((q) => `${q.stage}${q.round}`)).toEqual(['spec1']);
    expect(p.runs.filter((r) => r.task === 'spec_business').length).toBe(1);

    submitAnswers(p.id, { [specQs[0]!.id]: 'Reject it with an error' });
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.task === 'spec_business').length).toBe(1); // drafts are not redone after answering
  });

  it('lets the product owner end the interview early', async () => {
    let p = await start('autonomous');
    submitAnswers(p.id, Object.fromEntries(p.questions.map((q) => [q.id, 'Answer'])), true);
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.clarify.discoverDone).toBe(true);
    expect(p.questions.filter((q) => q.stage === 'discover').every((q) => q.round === 1)).toBe(true);
    expect(p.questions.some((q) => q.stage === 'spec')).toBe(true); // the spec stage still asks its own
  });

  it('turns assumptions found in a written brief or spec into further question rounds, then rewrites the document', async () => {
    let p = await start('every_stage', '[demo:assume]');
    // two ordinary discovery rounds
    for (let i = 0; i < 2; i++) {
      submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
      await whenSettled(p.id);
      p = reload(p.id);
    }
    // the brief was written, but it rested on an assumption: no approval yet, a question instead
    expect(p.status).toBe('awaiting_answers');
    expect(p.gate).toBeUndefined();
    const fromBrief = p.questions.filter((q) => q.answer === undefined);
    expect(fromBrief.map((q) => q.question)).toEqual(['Should greetings be available in more than one language?']);
    expect(fromBrief[0]!.round).toBe(3);

    submitAnswers(p.id, { [fromBrief[0]!.id]: 'English only' });
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.gate?.stage).toBe('discover'); // rewritten from the answer, now clean
    expect(p.gate?.summary).not.toMatch(/still assumptions/);
    expect(p.runs.filter((r) => r.task === 'brief').length).toBe(2);

    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    await whenSettled(p.id);
    p = reload(p.id);
    // the spec agent wrote an "Assumptions" section despite its instructions: caught from the document itself
    expect(p.status).toBe('awaiting_answers');
    const fromSpec = p.questions.filter((q) => q.answer === undefined);
    expect(fromSpec).toHaveLength(1); // the "None" bullet is not a question
    expect(fromSpec[0]!.context).toContain('Names are treated as case-sensitive.');
    expect(fromSpec[0]!.question).toBe('Is that what you want?');
    expect(fromSpec[0]!.stage).toBe('spec');

    submitAnswers(p.id, { [fromSpec[0]!.id]: 'Yes, that is right' });
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.gate?.stage).toBe('ideas'); // the specification's one approval
    expect(p.gate?.title).toBe('Specification');
    expect(fs.readFileSync(path.join(p.workspace, 'docs/spec.md'), 'utf8')).not.toMatch(/Assumptions/);
  });

  it('keeps assumptions, clearly counted, only when the owner ends the questions', async () => {
    let p = await start('every_stage', '[demo:assume]');
    submitAnswers(p.id, Object.fromEntries(p.questions.map((q) => [q.id, 'An answer'])), true);
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.status).toBe('awaiting_approval');
    expect(p.gate?.stage).toBe('discover');
    expect(p.gate?.summary).toMatch(/1 point\(s\) are still assumptions.*you ended the questions/);
  });

  it('gives each ticket to the right kind of developer, with UX design before architecture', async () => {
    let p = await start('autonomous', '[demo:devops]');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const who = (ticket: string) => p.runs.find((r) => r.task === 'implement' && r.ticketId === ticket)?.role;
    expect([who('T1'), who('T2'), who('T3')]).toEqual(['backend', 'frontend', 'devops']);
    const tasks = p.runs.map((r) => `${r.role}:${r.task}`);
    expect(tasks.indexOf('ux_designer:ux_design')).toBeLessThan(tasks.indexOf('architect:architecture'));
    expect(fs.existsSync(path.join(p.workspace, 'docs/ux.md'))).toBe(true);
    expect(fs.existsSync(path.join(p.workspace, 'scripts/run.sh'))).toBe(true);
  });

  it('tests the finished product as each persona and with a UX tester, and audits and attacks it as separate jobs', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    expect(p.verification?.verdict).toBe('pass');
    expect(p.verification?.coverage.map((c) => `${c.tester}:${c.applicable}`)).toEqual([
      'Administrator:false', 'Power user:true', 'Everyday user:true', 'First-time user:true', 'Assistive technology user:true', 'UX tester:true',
    ]);
    expect(p.verification?.findings.map((f) => `${f.source}:${f.severity}`)).toEqual(['Power user:minor']); // minor findings are reported, not blocking
    const tasks = p.runs.map((r) => `${r.role}:${r.task}`);
    expect(tasks.indexOf('security:security')).toBeLessThan(tasks.indexOf('pentester:pentest'));
    expect(tasks.lastIndexOf('ux_tester:ux_test')).toBeLessThan(tasks.indexOf('security:security'));
    for (const f of ['docs/test-report.md', 'docs/security-report.md', 'docs/pentest-report.md']) expect(fs.existsSync(path.join(p.workspace, f)), f).toBe(true);
    expect(fs.readFileSync(path.join(p.workspace, 'docs/test-report.md'), 'utf8')).toContain('not applicable to this product');
  });

  it('sends a serious tester finding to the right developer, then tests again', async () => {
    let p = await start('autonomous', '[demo:usability]');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    expect(p.verification?.verdict).toBe('pass');
    const fix = p.runs.filter((r) => r.task === 'verify_fix');
    expect(fix.map((r) => r.role)).toEqual(['frontend']);
    expect(p.runs.filter((r) => r.task === 'ux_test').length).toBe(2); // everything was tested again after the fix
  });

  it('hard stops: tester findings that fixes cannot resolve, and an exploitable weakness, reach the owner when autonomous', async () => {
    let p = await start('autonomous', '[demo:unusable] [demo:exploit]');
    p = await answer(p.id);
    expect(p.gate?.stage).toBe('verify');
    expect(p.verification?.verdict).toBe('fail');
    expect(p.gate?.reasons?.[0]).toMatch(/automatic fixes did not resolve/);
    expect(p.runs.filter((r) => r.task === 'verify_fix').map((r) => r.role)).toEqual(['devops', 'devops', 'devops']); // capped
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.gate?.stage).toBe('security');
    expect(p.security?.findings.map((f) => f.source)).toEqual(['pentest']);
    expect(p.gate?.reasons?.[0]).toMatch(/penetration test/);
  });
});

describe('verification you can rely on', () => {
  it('checks a clean copy of the commit: code that only works with leftover files is caught', async () => {
    let p = await start('autonomous', '[demo:leftover]');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    // The first attempt imported a file that exists in the developer's folder but is not in git.
    // Checked in place it would have passed; checked clean it failed, and a repair followed.
    expect(p.runs.filter((r) => r.ticketId === 'T1' && (r.task === 'implement' || r.task === 'fix')).map((r) => r.task)).toEqual(['implement', 'fix']);
    expect(t1.attempts).toBe(2);
    expect(fs.existsSync(path.join(p.workspace, 'node_modules'))).toBe(false); // the leftover never reached the project folder either
  });

  it('ties every result to exact commits and records which test line exercised each example', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    expect(t1.evidence?.candidateSha).toMatch(/^[0-9a-f]{40}$/);
    expect(t1.checks?.every((c) => c.sha === t1.evidence?.candidateSha)).toBe(true);
    expect(git(p.workspace, 'merge-base', '--is-ancestor', t1.evidence!.candidateSha, 'main')).toBe(''); // the verified commit is what was merged
    expect(Object.fromEntries(Object.entries(t1.exampleResults!).map(([id, e]) => [id, e.state]))).toEqual({ E1: 'passed', E2: 'passed' });
    expect(t1.exampleResults!.E2!.line).toContain('E2 rejecting an empty name');
    expect(p.integration?.every((c) => c.sha === git(p.workspace, 'rev-parse', 'main~1').trim() || c.sha?.length === 40)).toBe(true);
    const record = fs.readFileSync(path.join(p.workspace, 'docs/delivery-record.md'), 'utf8');
    expect(record).toContain(t1.evidence!.candidateSha.slice(0, 8));
    expect(record).toContain('E3 greeting from the command line');
  });

  it('checks again, instead of merging, when the main branch moved after a ticket was verified', async () => {
    let p = await start('every_stage');
    p = await answer(p.id);
    while (p.gate?.ticketId !== 'T1') {
      await decideGate(p.id, 'approve', '');
      await whenSettled(p.id);
      p = await answer(p.id);
    }
    const before = p.tickets[0]!.evidence!;
    // Someone commits to main while the ticket waits for approval.
    git(p.workspace, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(p.workspace, 'NOTES.md'), 'a change on main\n');
    git(p.workspace, 'add', '-A');
    git(p.workspace, 'commit', '-q', '-m', 'unrelated change on main');
    const movedMain = git(p.workspace, 'rev-parse', 'main').trim();

    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    const after = p.tickets[0]!.evidence!;
    expect(after.baseSha).toBe(movedMain); // the old result was about a different base, so it was not used
    expect(after.candidateSha).not.toBe(before.candidateSha);
    expect(p.tickets[0]!.status).toBe('done');
    expect(fs.existsSync(path.join(p.workspace, 'NOTES.md'))).toBe(true);
  });

  it('refuses to start a ticket on a main branch that already fails, and says so', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    const ticket = p.tickets[1]!;
    await expect(ensureBaseline(p, ticket)).resolves.toBeUndefined(); // main is healthy

    fs.writeFileSync(path.join(p.workspace, 'test/broken.test.js'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('broken before the ticket', () => assert.equal(1, 2));\n");
    git(p.workspace, 'add', '-A');
    git(p.workspace, 'commit', '-q', '-m', 'break main');
    await expect(ensureBaseline(p, ticket)).rejects.toThrow(/main branch already fails its checks.*not that ticket's doing/s);
  });

  it('stops repairing when an attempt fails in exactly the same way as the one before', async () => {
    let p = await start('autonomous', '[demo:stuck]');
    p = await answer(p.id);
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/failed in exactly the same way/);
    const t1 = p.tickets[0]!;
    expect(t1.status).toBe('blocked');
    expect(t1.attempts).toBe(2); // not the full three: the second told us nothing new
    expect(t1.exampleResults!.E1!.state).toBe('failed');
  });
});

describe('resuming instead of restarting', () => {
  it('does not pay the developer again when only the review was interrupted', async () => {
    let p = await start('autonomous', '[demo:crash-review]');
    p = await answer(p.id);
    expect(p.status).toBe('failed');
    const devRuns = () => p.runs.filter((r) => r.ticketId === 'T1' && (r.task === 'implement' || r.task === 'fix')).length;
    expect(devRuns()).toBe(1);
    retry(p.id);
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.status).toBe('done');
    expect(devRuns()).toBe(1); // the committed work was checked and reviewed, not redone
    expect(p.runs.filter((r) => r.task === 'acceptance' && r.ticketId === 'T1').length).toBe(1);
    expect(p.tickets[0]!.attempts).toBe(1);
  });

  it('does not rerun testers or the audit that already reported', async () => {
    let p = await start('autonomous', '[demo:crash-ux] [demo:crash-pentest]');
    p = await answer(p.id);
    expect(p.stage).toBe('verify');
    expect(p.status).toBe('failed');
    retry(p.id);
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.stage).toBe('security'); // testing finished; the penetration tester's tool then died once
    expect(p.runs.filter((r) => r.task === 'persona_test').length).toBe(5); // five personas, each once
    retry(p.id);
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.task === 'security').length).toBe(1); // the audit was not repeated
    expect(p.runs.filter((r) => r.task === 'pentest').length).toBe(2);
  });
});

describe('documentation', () => {
  it('writes a guide per kind of reader after everything else, and has a different agent follow them', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const tasks = p.runs.map((r) => `${r.role}:${r.task}`);
    expect(tasks.indexOf('writer:docs_write')).toBeGreaterThan(tasks.indexOf('pentester:pentest')); // the final product is what gets documented
    expect(tasks.indexOf('tester:docs_check')).toBeGreaterThan(tasks.indexOf('writer:docs_write'));
    expect(p.documentation?.verdict).toBe('pass');
    expect(p.documentation?.guides.map((g) => `${g.audience}:${g.applicable}`)).toEqual(['end_user:true', 'administrator:false', 'developer:true']);
    for (const f of ['README.md', 'docs/user-guide.md', 'docs/developer-guide.md']) expect(fs.existsSync(path.join(p.workspace, f)), f).toBe(true);
    expect(fs.existsSync(path.join(p.workspace, 'docs/admin-guide.md'))).toBe(false); // not invented for a product with nothing to administer
    expect(fs.readFileSync(path.join(p.workspace, 'docs/delivery-record.md'), 'utf8')).toContain('administrator: not applicable');
    expect(git(p.workspace, 'status', '--porcelain').trim()).toBe('');
  });

  it('sends the writer back when following a guide does not work', async () => {
    let p = await start('autonomous', '[demo:baddocs]');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.task === 'docs_write').length).toBe(2);
    expect(p.documentation?.verdict).toBe('pass');
    expect(fs.readFileSync(path.join(p.workspace, 'docs/user-guide.md'), 'utf8')).toContain('node src/cli.js Ada');
  });

  it('cannot change the product or the specification while documenting', async () => {
    const { buildPrompt } = await import('../src/server/engine/playbook.ts');
    expect(buildPrompt('writer', 'docs_write', { outputFile: 'x.json', problem: '' }, 'ultracave')).toContain('always plain language');
    const { enforcePathRule } = await import('../src/server/engine/git.ts');
    const { GUIDE_FILES } = await import('../src/server/engine/runner.ts');
    let p = await start('autonomous');
    p = await answer(p.id);
    fs.writeFileSync(path.join(p.workspace, 'src/greet.js'), 'export const greet = () => "changed";\n');
    fs.writeFileSync(path.join(p.workspace, 'docs/user-guide.md'), '# revised\n');
    fs.writeFileSync(path.join(p.workspace, 'docs/spec.md'), '# rewritten\n');
    expect((await enforcePathRule(p.workspace, { allow: GUIDE_FILES })).sort()).toEqual(['docs/spec.md', 'src/greet.js']);
    expect(fs.readFileSync(path.join(p.workspace, 'docs/user-guide.md'), 'utf8')).toBe('# revised\n');
  });
});

describe('improving the code without changing what it does', () => {
  it('reviews the whole codebase after the build and, when autonomous, carries out only clear wins', async () => {
    let p = await start('autonomous', '[demo:refactor]');
    p = await answer(p.id);
    expect(p.status).toBe('done');
    const tasks = p.runs.map((r) => `${r.role}:${r.task}${r.ticketId ? `:${r.ticketId}` : ''}`);
    expect(tasks.indexOf('architect:arch_review')).toBeGreaterThan(tasks.lastIndexOf('reviewer:review:T2'));
    expect(tasks.indexOf('architect:arch_review')).toBeLessThan(tasks.indexOf('persona_tester:persona_test')); // what gets tested is the improved code
    expect(p.refactoring?.candidates.map((c) => `${c.id}:${c.status}`)).toEqual(['R1:done', 'R2:not_selected']); // high value and low risk only
    expect(tasks).toContain('backend:refactor:R1');
    expect(tasks).toContain('reviewer:review:R1');
    expect(fs.existsSync(path.join(p.workspace, 'src/validate.js'))).toBe(true);
    expect(p.integration?.every((c) => c.ok)).toBe(true);
    expect(Object.values(p.tickets.find((t) => t.id === 'T1')!.exampleResults!).every((e) => e.state === 'passed')).toBe(true); // same behaviour, proven again on the new structure
    expect(fs.readFileSync(path.join(p.workspace, 'docs/delivery-record.md'), 'utf8')).toContain('R1 Give name validation its own module: done');
  });

  it('passes the reviewers\' structural notes to the architect instead of having developers tidy mid-ticket', async () => {
    const { buildPrompt } = await import('../src/server/engine/playbook.ts');
    const dev = buildPrompt('backend', 'implement', { ticketId: 'T1', ticketTitle: 't', ticketDescription: '', ticketExamples: '', ticketPaths: '' });
    expect(dev).not.toMatch(/then tidy/i);
    expect(dev).toMatch(/reshaping existing code has its own tickets after review/i);
    let p = await start('autonomous', '[demo:refactor]');
    p = await answer(p.id);
    const run = p.runs.find((r) => r.task === 'arch_review')!;
    const prompt = fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${run.id}.md`), 'utf8');
    expect(prompt).toContain('(noted while reviewing T1) The rule for a valid name could live in its own module.');
  });

  it('lets the owner choose which improvements to make, including none', async () => {
    let p = await start('key_decisions', '[demo:refactor]');
    p = await answer(p.id);
    while (p.gate && p.gate.stage !== 'improve') {
      await decideGate(p.id, 'approve', '');
      await whenSettled(p.id);
      p = await answer(p.id);
    }
    expect(p.gate?.stage).toBe('improve');
    expect(p.refactoring?.candidates.map((c) => c.status)).toEqual(['proposed', 'proposed']);
    await decideGate(p.id, 'approve', '', ['R2']); // not the suggested one
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.refactoring?.candidates.map((c) => `${c.id}:${c.status}`)).toEqual(['R1:not_selected', 'R2:done']);
    expect(fs.existsSync(path.join(p.workspace, 'src/format.js'))).toBe(true);
    expect(fs.existsSync(path.join(p.workspace, 'src/validate.js'))).toBe(false);

    let q = await start('key_decisions', '[demo:refactor]');
    q = await answer(q.id);
    while (q.gate && q.gate.stage !== 'improve') {
      await decideGate(q.id, 'approve', '');
      await whenSettled(q.id);
      q = await answer(q.id);
    }
    await decideGate(q.id, 'approve', '', []);
    await whenSettled(q.id);
    q = reload(q.id);
    expect(q.tickets.filter((t) => t.kind === 'refactor')).toEqual([]);
    expect(q.stage).not.toBe('improve');
  });

  it('drops a refactoring that changes behaviour, leaving the code as it was and the project moving', async () => {
    let p = await start('autonomous', '[demo:badrefactor]');
    p = await answer(p.id);
    expect(p.status).toBe('done'); // an optional improvement never blocks delivery
    const r1 = p.refactoring!.candidates.find((c) => c.id === 'R1')!;
    expect(r1.status).toBe('abandoned');
    expect(r1.note).toMatch(/same way|not accepted/);
    expect(p.tickets.some((t) => t.kind === 'refactor')).toBe(false);
    expect(fs.existsSync(path.join(p.workspace, 'src/validate.js'))).toBe(false); // never merged
    expect(fs.readFileSync(path.join(p.workspace, 'src/greet.js'), 'utf8')).toContain("name.trim() === ''"); // the original rule still stands
    expect(git(p.workspace, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
  });
});

describe('handing work to a fresh session, and knowing when it is stuck', () => {
  it('writes a handoff from the harness\'s own records before a repair, with full check logs beside it', async () => {
    let p = await start('every_stage', '[demo:leftover]');
    p = await answer(p.id);
    while (p.gate && p.gate.ticketId !== 'T1') {
      await decideGate(p.id, 'approve', '');
      await whenSettled(p.id);
      p = await answer(p.id);
    }
    const t1 = p.tickets[0]!;
    expect(t1.attemptLog?.map((a) => `${a.task}:${a.outcome}`)).toEqual(['first build:checks_failed', 'repair:accepted']);
    expect(t1.attemptLog![0]!.failed[0]).toMatchObject({ name: 'test', exitCode: 1 });
    expect(t1.attemptLog![1]!.changed).toContain('src/greet.js');
    expect(t1.evidence?.diffStat).toContain('src/greet.js');
    expect(t1.checks?.every((c) => c.exitCode === 0)).toBe(true);

    // The ticket is waiting for approval, so its working copy is still there to look at.
    const { workDir } = await import('../src/server/core/store.ts');
    const dir = workDir(p.id, 'ticket-T1');
    const handoff = fs.readFileSync(path.join(dir, '.harness/tmp/handoff.md'), 'utf8');
    expect(handoff).toContain('written by the harness from its records');
    expect(handoff).toContain('You may change only: src/greet.js, test/');
    expect(handoff).toMatch(/test: FAILED \(exit status 1\)/);
    expect(handoff).toContain('Attempt 1 (first build): checks failed');
    expect(fs.readFileSync(path.join(dir, '.harness/tmp/checks/test.log'), 'utf8')).toContain('exit status: 1');
    const fixRun = p.runs.find((r) => r.task === 'fix' && r.ticketId === 'T1')!;
    expect(fs.readFileSync(path.join(dir, `.harness/tmp/prompt-${fixRun.id}.md`), 'utf8')).toContain('Read `.harness/tmp/handoff.md`');
  });

  it('reports a stuck ticket with the failing command and what was tried', async () => {
    let p = await start('autonomous', '[demo:stuck]');
    p = await answer(p.id);
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/is stuck/);
    expect(p.error).toMatch(/Last failing command: `node --test "acceptance\/\*\.test\.js"` \(exit status 1\)/);
    expect(p.error).toMatch(/Attempt 1: checks failed[\s\S]*Attempt 2: checks failed/);
  });
});

describe('further ideas after the specification is drafted', () => {
  const sortTo = async (p: Project, choices: Record<string, 'now' | 'later' | 'no'>) => {
    await decideGate(p.id, 'approve', '', undefined, choices);
    await whenSettled(p.id);
    return reload(p.id);
  };

  it('always stops for the owner to sort the ideas, even when autonomous, before anything is approved or frozen', async () => {
    let p = await start('autonomous', '[demo:ideas]');
    p = await answer(p.id);
    expect(p.status).toBe('awaiting_approval');
    expect(p.gate?.stage).toBe('ideas');
    expect(p.gate?.reasons?.[0]).toMatch(/Only you decide what is added/);
    expect(p.ideas?.items.map((i) => i.id)).toEqual(['I1', 'I2', 'I3']);
    expect(p.spec).toBeUndefined(); // nothing is frozen yet
    expect(p.runs.map((r) => r.task)).not.toContain('architecture');
  });

  it('asks new questions about the ideas chosen for now, writes them into the specification, and keeps an inventory of all three lists', async () => {
    let p = await start('autonomous', '[demo:ideas]');
    p = await answer(p.id);
    p = await sortTo(p, { I1: 'now', I2: 'later', I3: 'no' });

    expect(p.status).toBe('awaiting_answers'); // a new round, about the chosen idea
    const asked = p.questions.filter((q) => q.answer === undefined);
    expect(asked.map((q) => `${q.stage}:${q.title}`)).toEqual(['ideas:Separator between names']);
    const ideaRun = p.runs.find((r) => r.task === 'idea_questions')!;
    const prompt = fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${ideaRun.id}.md`), 'utf8');
    expect(prompt).toContain('I1 Greet several people at once');
    expect(prompt).not.toContain('Greetings in other languages'); // only the ones chosen for now

    p = await answer(p.id);
    expect(p.status).toBe('done'); // autonomous: the specification itself needs no approval at this level
    expect(p.ideas?.merged).toBe(true);
    expect(p.runs.filter((r) => r.task === 'spec').length).toBe(2); // drafted once, rewritten once with the chosen idea
    const rewrite = p.runs.filter((r) => r.task === 'spec')[1]!;
    const specPrompt = fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${rewrite.id}.md`), 'utf8');
    expect(specPrompt).toContain('The product owner chose to add these to this version');
    expect(specPrompt).toContain('How should several names be given?'); // the owner's decision about the idea reaches the specification
    expect(specPrompt).toContain('An answer');

    const inventory = fs.readFileSync(path.join(p.workspace, 'docs/ideas.md'), 'utf8');
    expect(inventory).toMatch(/## In this version[\s\S]*I1 Greet several people at once[\s\S]*## For a later version[\s\S]*I2 Greetings in other languages[\s\S]*## Not wanted[\s\S]*I3 Remember favourite names/);
    expect(fs.readFileSync(path.join(p.workspace, 'docs/delivery-record.md'), 'utf8')).toContain('I2 Greetings in other languages: kept for a later version');
    expect(p.spec?.version).toBe(1);
  });

  it('keeps for later anything the owner did not decide, asks nothing when nothing is chosen for now, and approves the specification once', async () => {
    let p = await start('key_decisions', '[demo:ideas]');
    p = await answer(p.id);
    expect(p.gate?.title).toMatch(/3 further idea/);
    p = await sortTo(p, { I3: 'no' });
    expect(p.ideas?.items.map((i) => i.decision)).toEqual(['later', 'later', 'no']);
    expect(p.runs.map((r) => r.task)).not.toContain('idea_questions');
    expect(p.runs.filter((r) => r.task === 'spec').length).toBe(1); // nothing to add, so not rewritten
    expect(p.gate?.stage).toBe('ideas');
    expect(p.gate?.title).toBe('Specification'); // now the one approval of the specification
    expect(p.gate?.summary).toMatch(/2 idea\(s\) are kept for a later version/);
    expect(p.gate?.artifacts).toContain('docs/ideas.md');
    expect(p.spec).toBeUndefined();
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    expect(reload(p.id).spec?.version).toBe(1); // frozen only now
  });
});

describe('the harness\'s own working files', () => {
  it('survive an architect rewriting the project\'s ignore file, and are never committed or policed', async () => {
    let p = await start('autonomous', '[demo:gitignore]');
    p = await answer(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done'); // before the fix this stopped at Plan: "did not produce a valid .harness/tmp/tickets.json"
    expect(p.tickets.length).toBe(2);
    expect(fs.readFileSync(path.join(p.workspace, '.gitignore'), 'utf8')).not.toContain('.harness'); // the architect's file was left alone
    expect(git(p.workspace, 'ls-files', '.harness/tmp').trim()).toBe(''); // nothing from the working folder is in git
    expect(git(p.workspace, 'status', '--porcelain').trim()).toBe('');
    expect(p.runs.every((r) => !r.reverted?.some((f) => f.startsWith('.harness/tmp/')))).toBe(true);
  });

  it('takes working files back out of git if an earlier version committed them', async () => {
    const { protectScratch, initWorkspace, commitAll } = await import('../src/server/engine/git.ts');
    const os = await import('node:os');
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'codeharness-scratch-'));
    await initWorkspace(ws);
    fs.writeFileSync(path.join(ws, '.gitignore'), 'node_modules/\n');
    fs.writeFileSync(path.join(ws, '.harness/tmp/tickets.json'), '{}');
    git(ws, 'add', '-f', '.harness/tmp/tickets.json', '.gitignore');
    git(ws, 'commit', '-q', '-m', 'as an older version left it');
    expect(git(ws, 'ls-files', '.harness/tmp').trim()).toBe('.harness/tmp/tickets.json');
    await protectScratch(ws);
    await commitAll(ws, 'checkpoint');
    expect(git(ws, 'ls-files', '.harness/tmp').trim()).toBe('');
    expect(fs.existsSync(path.join(ws, '.harness/tmp/tickets.json'))).toBe(true); // the file itself stays
    fs.writeFileSync(path.join(ws, '.harness/tmp/tickets.json'), '{"changed":true}');
    expect(git(ws, 'status', '--porcelain').trim()).toBe(''); // and git no longer notices it
  });
});

describe('who may change what under acceptance/', () => {
  it('lets a setup ticket build shared test support there, while the QA engineer\'s tests stay off limits', async () => {
    let p = await start('autonomous', '[demo:testinfra]');
    p = await answer(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.tickets[0]!.attempts).toBe(1); // not undone and retried again and again
    expect(fs.existsSync(path.join(p.workspace, 'acceptance/support/helper.js'))).toBe(true);
    expect(p.runs.find((r) => r.ticketId === 'T1' && r.task === 'implement')!.reverted).toBeUndefined();
    expect(p.protectedTests?.sort()).toEqual(['acceptance/cli.acceptance.test.js', 'acceptance/greet.acceptance.test.js']);
  });

  it('still undoes a developer\'s edit to a test the QA engineer wrote, and to support its ticket does not list', async () => {
    const { pathRuleFor } = await import('../src/server/engine/runner.ts');
    const { matchesPath } = await import('../src/server/engine/git.ts');
    const ticket = { allowedPaths: ['src/', 'acceptance/support/'] } as never;
    const rule = pathRuleFor('fix', ticket, ['acceptance/login.spec.ts']);
    const blocked = (f: string) => (rule.deny ?? []).some((d) => matchesPath(f, d)) || !(rule.allow ?? []).some((a) => matchesPath(f, a));
    expect(blocked('acceptance/login.spec.ts')).toBe(true); // the QA engineer's test
    expect(blocked('acceptance/support/fake-service.ts')).toBe(false); // listed shared support
    expect(blocked('acceptance/fixtures/posts.json')).toBe(true); // not listed for this ticket
    expect(blocked('src/app.ts')).toBe(false);
    expect(blocked('docs/spec.md')).toBe(true);
    expect(blocked('.harness/checks.json')).toBe(true);
  });

  it('works out the QA engineer\'s tests from history for a project started before they were tracked', async () => {
    let p = await start('autonomous');
    p = await answer(p.id);
    const { addedByCommits } = await import('../src/server/engine/git.ts');
    expect((await addedByCommits(p.workspace, ': acceptance tests$', 'acceptance/')).sort()).toEqual(['acceptance/cli.acceptance.test.js', 'acceptance/greet.acceptance.test.js']);
  });
});
