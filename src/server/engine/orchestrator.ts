import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { gateRequired, nextStage, type GateKind } from '../../shared/pipeline.ts';
import type { Autonomy, Project, SecurityFinding, StageId, Ticket } from '../../shared/types.ts';
import { getSettings } from '../agents/registry.ts';
import { isValidId, loadProject, WORKSPACES_DIR } from '../core/store.ts';
import { describeFailures, loadChecks, runChecks } from './checks.ts';
import { checkoutBranch, checkoutMain, commitAll, hasDiffFromMain, initWorkspace, mergeIntoMain } from './git.ts';
import { persist, runAgent, runAgentForJson } from './runner.ts';
import { runScanners } from '../security/scan.ts';

// ---------- output contracts the agents must satisfy ----------

const QuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(20),
        question: z.string().min(1),
        why: z.string().optional(),
        options: z.array(z.string()).max(6).optional(),
        recommended: z.string().optional(),
      }),
    )
    .min(1)
    .max(10),
});

const TicketsSchema = z.object({
  tickets: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9-]{1,12}$/),
        title: z.string().min(1),
        description: z.string().default(''),
        acceptance: z.array(z.string()).default([]),
        dependsOn: z.array(z.string()).default([]),
        module: z.string().optional(),
      }),
    )
    .min(1)
    .max(60),
});

const ReviewSchema = z.object({
  verdict: z.enum(['approve', 'changes']),
  summary: z.string().default(''),
  findings: z
    .array(z.object({ severity: z.enum(['blocker', 'major', 'minor']), file: z.string().optional(), summary: z.string() }))
    .default([]),
});

const SecuritySchema = z.object({
  verdict: z.enum(['pass', 'fail']),
  summary: z.string().default(''),
  findings: z
    .array(
      z.object({
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        title: z.string(),
        file: z.string().optional(),
        recommendation: z.string().optional(),
      }),
    )
    .default([]),
});

// ---------- project lifecycle ----------

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
}

export async function createProject(input: { name: string; idea: string; autonomy: Autonomy; demo: boolean }): Promise<Project> {
  const id = `${slugify(input.name)}-${Date.now().toString(36)}`;
  const project: Project = {
    id,
    name: input.name,
    idea: input.idea,
    autonomy: input.autonomy,
    demo: input.demo,
    workspace: path.join(WORKSPACES_DIR, id),
    createdAt: new Date().toISOString(),
    stage: 'discover',
    status: 'idle',
    questions: [],
    feedback: {},
    tickets: [],
    runs: [],
  };
  await initWorkspace(project.workspace);
  persist(project);
  kick(id);
  return project;
}

const active = new Map<string, Promise<void>>();

/** Start the engine for a project unless it is already working on it. */
export function kick(id: string): void {
  if (active.has(id)) return;
  const done = loop(id).finally(() => active.delete(id));
  active.set(id, done);
}

/** Resolves when the engine stops working on the project (used by tests). */
export async function whenSettled(id: string): Promise<void> {
  while (active.has(id)) await active.get(id);
}

async function loop(id: string): Promise<void> {
  for (;;) {
    const project = loadProject(id);
    if (!project || project.status !== 'idle') return;
    project.status = 'running';
    project.error = undefined;
    persist(project);
    try {
      await step(project);
      if (project.status === 'running') project.status = 'idle';
    } catch (err) {
      project.status = 'failed';
      project.error = err instanceof Error ? err.message : String(err);
    }
    persist(project);
  }
}

/** Mark projects that were mid-run when the server stopped, so the owner can retry them. */
export function recoverInterrupted(projects: Project[]): void {
  for (const p of projects) {
    if (p.status !== 'running') continue;
    p.status = 'failed';
    p.error = 'The harness was stopped while this step was running. Press Retry to run the step again.';
    for (const r of p.runs) if (r.status === 'running') Object.assign(r, { status: 'error', note: 'Interrupted', endedAt: new Date().toISOString() });
    persist(p);
  }
}

// ---------- gates ----------

function finishStage(project: Project, stage: Exclude<StageId, 'build' | 'done'>, gate: { title: string; summary: string; artifacts: string[] }): void {
  delete project.feedback[stage];
  if (gateRequired(project.autonomy, stage as GateKind)) {
    project.gate = { stage, ...gate };
    project.status = 'awaiting_approval';
  } else {
    advance(project);
  }
}

function advance(project: Project): void {
  project.gate = undefined;
  project.stage = nextStage(project.stage);
  project.status = project.stage === 'done' ? 'done' : 'idle';
}

export async function decideGate(id: string, decision: 'approve' | 'changes', feedback: string): Promise<Project> {
  const project = mustLoad(id);
  const gate = project.gate;
  if (project.status !== 'awaiting_approval' || !gate) throw new Error('This project is not waiting for an approval.');
  const ticket = gate.ticketId ? project.tickets.find((t) => t.id === gate.ticketId) : undefined;
  project.gate = undefined;
  if (decision === 'approve') {
    if (ticket) {
      await mergeTicket(project, ticket);
      project.status = 'idle';
    } else {
      advance(project);
    }
  } else {
    if (!feedback.trim()) throw new Error('Please say what should change.');
    if (ticket) {
      ticket.feedback = feedback;
      ticket.status = 'todo';
    } else {
      project.feedback[gate.stage] = feedback;
    }
    project.status = 'idle';
  }
  persist(project);
  kick(id);
  return project;
}

export function submitAnswers(id: string, answers: Record<string, string>): Project {
  const project = mustLoad(id);
  if (project.status !== 'awaiting_answers') throw new Error('This project is not waiting for answers.');
  for (const q of project.questions) q.answer = (answers[q.id] ?? '').trim() || '(no answer given)';
  project.status = 'idle';
  persist(project);
  kick(id);
  return project;
}

export function retry(id: string): Project {
  const project = mustLoad(id);
  if (project.status !== 'failed') throw new Error('Only a failed project can be retried.');
  for (const t of project.tickets) if (t.status === 'blocked' || t.status === 'in_progress') t.status = 'todo';
  project.status = 'idle';
  project.error = undefined;
  persist(project);
  kick(id);
  return project;
}

export function setAutonomy(id: string, autonomy: Autonomy): Project {
  const project = mustLoad(id);
  project.autonomy = autonomy;
  persist(project);
  return project;
}

function mustLoad(id: string): Project {
  const project = isValidId(id) ? loadProject(id) : undefined;
  if (!project) throw new Error('Project not found.');
  return project;
}

// ---------- stages ----------

const feedbackBlock = (text?: string) =>
  text ? `A previous version of this document exists. The product owner asked for these changes:\n\n> ${text.replace(/\n/g, '\n> ')}\n\nRevise the existing files accordingly.` : '';

async function step(project: Project): Promise<void> {
  const ws = project.workspace;
  switch (project.stage) {
    case 'discover': {
      await checkoutMain(ws);
      if (project.questions.length === 0) {
        const out = await runAgentForJson(project, { role: 'analyst', task: 'questions', outputFile: '.harness/tmp/questions.json' }, QuestionsSchema);
        project.questions = out.questions;
        project.status = 'awaiting_answers';
        return;
      }
      const answers = project.questions.map((q) => `- **${q.question}**\n  ${q.answer ?? ''}`).join('\n');
      await runAgent(project, { role: 'analyst', task: 'brief', vars: { answers, feedback: feedbackBlock(project.feedback.discover) } });
      requireFile(ws, 'docs/brief.md', 'analyst');
      await commitAll(ws, 'docs: product brief');
      finishStage(project, 'discover', { title: 'Product brief', summary: 'The analyst turned your idea and answers into a one-page brief. Check that it describes what you want.', artifacts: existing(ws, ['docs/brief.md', 'docs/glossary.md']) });
      return;
    }
    case 'spec': {
      await checkoutMain(ws);
      await runAgent(project, { role: 'analyst', task: 'spec', vars: { feedback: feedbackBlock(project.feedback.spec) } });
      requireFile(ws, 'docs/spec.md', 'analyst');
      await commitAll(ws, 'docs: specification');
      finishStage(project, 'spec', { title: 'Specification', summary: 'This is the contract for the first version. Anything not listed here will not be built.', artifacts: ['docs/spec.md'] });
      return;
    }
    case 'architecture': {
      await checkoutMain(ws);
      await runAgent(project, { role: 'architect', task: 'architecture', vars: { feedback: feedbackBlock(project.feedback.architecture) } });
      requireFile(ws, 'docs/architecture.md', 'architect');
      loadChecks(ws); // fails with a clear message if missing or invalid
      await commitAll(ws, 'docs: architecture and decisions');
      finishStage(project, 'architecture', { title: 'Architecture', summary: 'The architect chose the technology and the module structure. The decision records explain the trade-offs. The checks file lists the commands that will verify every ticket.', artifacts: [...existing(ws, ['docs/architecture.md']), ...listDocs(ws, 'docs/adr'), '.harness/checks.json'] });
      return;
    }
    case 'plan': {
      await checkoutMain(ws);
      const out = await runAgentForJson(project, { role: 'planner', task: 'plan', outputFile: '.harness/tmp/tickets.json', vars: { feedback: feedbackBlock(project.feedback.plan) } }, TicketsSchema);
      const ids = new Set(out.tickets.map((t) => t.id));
      project.tickets = out.tickets.map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => ids.has(d) && d !== t.id), status: 'todo', attempts: 0 }));
      const list = project.tickets.map((t) => `- **${t.id}** ${t.title}${t.dependsOn.length ? ` (after ${t.dependsOn.join(', ')})` : ''}`).join('\n');
      finishStage(project, 'plan', { title: 'Ticket plan', summary: `The work was cut into ${project.tickets.length} tickets:\n\n${list}`, artifacts: [] });
      return;
    }
    case 'build': {
      const ticket = project.tickets.find((t) => t.status === 'todo' && t.dependsOn.every((d) => project.tickets.find((x) => x.id === d)?.status === 'done'));
      if (ticket) return buildTicket(project, ticket);
      if (project.tickets.every((t) => t.status === 'done')) return advance(project);
      throw new Error('Some tickets can never start because the tickets they depend on are not finished. Check the ticket plan.');
    }
    case 'security':
      return securityStage(project);
    case 'done':
      project.status = 'done';
      return;
  }
}

const ticketVars = (t: Ticket) => ({
  ticketId: t.id,
  ticketTitle: t.title,
  ticketDescription: t.description,
  ticketAcceptance: t.acceptance.map((a) => `- ${a}`).join('\n') || '- (none listed)',
});

async function buildTicket(project: Project, ticket: Ticket): Promise<void> {
  const ws = project.workspace;
  const max = getSettings().maxFixAttempts;
  ticket.status = 'in_progress';
  persist(project);
  await checkoutMain(ws);
  await checkoutBranch(ws, `ticket/${ticket.id.toLowerCase()}`);

  let problem = ticket.feedback ? `The product owner asked for changes:\n\n${ticket.feedback}` : undefined;
  if (!problem && ticket.attempts > 0) problem = 'The previous attempt did not finish. Inspect the current state of the code and complete the ticket.';
  ticket.feedback = undefined;

  let accepted = false;
  for (let i = 0; i < max && !accepted; i++) {
    ticket.attempts++;
    await runAgent(project, { role: 'implementer', task: problem ? 'fix' : 'implement', ticket, vars: { ...ticketVars(ticket), problem: problem ?? '' } });
    await commitAll(ws, `${ticket.id}: ${ticket.title}`);
    if (!(await hasDiffFromMain(ws))) {
      problem = 'No changes were made to the code. Implement the ticket.';
      continue;
    }
    ticket.checks = await runChecks(ws);
    persist(project);
    if (ticket.checks.some((c) => !c.ok)) {
      problem = describeFailures(ticket.checks);
      continue;
    }
    ticket.review = await runAgentForJson(project, { role: 'reviewer', task: 'review', ticket, outputFile: `.harness/tmp/review-${ticket.id}.json`, vars: ticketVars(ticket) }, ReviewSchema);
    const serious = ticket.review.findings.filter((f) => f.severity !== 'minor');
    if (ticket.review.verdict === 'changes' && serious.length > 0) {
      problem = `The code reviewer requested changes:\n\n${serious.map((f) => `- [${f.severity}] ${f.file ?? ''} ${f.summary}`).join('\n')}`;
      continue;
    }
    accepted = true;
  }

  if (!accepted) {
    ticket.status = 'blocked';
    throw new Error(`Ticket ${ticket.id} was not accepted after ${max} attempts. Last problem:\n\n${(problem ?? '').slice(0, 1500)}`);
  }
  if (gateRequired(project.autonomy, 'ticket')) {
    ticket.status = 'awaiting_approval';
    project.gate = { stage: 'build', ticketId: ticket.id, title: `Ticket ${ticket.id}: ${ticket.title}`, summary: `Checks passed and the reviewer's verdict is "${ticket.review?.verdict}". ${ticket.review?.summary ?? ''}\n\nApproving merges this ticket into the main branch.`, artifacts: [] };
    project.status = 'awaiting_approval';
  } else {
    await mergeTicket(project, ticket);
  }
}

async function mergeTicket(project: Project, ticket: Ticket): Promise<void> {
  await mergeIntoMain(project.workspace, `ticket/${ticket.id.toLowerCase()}`, `Merge ${ticket.id}: ${ticket.title}`);
  ticket.status = 'done';
}

async function securityStage(project: Project): Promise<void> {
  const ws = project.workspace;
  const max = getSettings().maxFixAttempts;
  const gated = gateRequired(project.autonomy, 'security');
  await checkoutMain(ws);
  let problem = project.feedback.security ? `The product owner asked for these to be fixed:\n\n${project.feedback.security}` : undefined;

  for (let attempt = 0; ; attempt++) {
    if (problem) {
      await runAgent(project, { role: 'implementer', task: 'security_fix', vars: { problem } });
      await commitAll(ws, 'fix: address security findings');
      const checks = await runChecks(ws);
      if (checks.some((c) => !c.ok)) throw new Error(`The security fix broke the project's checks:\n\n${describeFailures(checks).slice(0, 1500)}`);
    }
    const scan = await runScanners(ws);
    const scannerResults = [...scan.notes.map((n) => `- ${n}`), ...scan.findings.map((f) => `- [${f.severity}] ${f.title} (${f.file ?? 'n/a'})`), scan.findings.length === 0 ? '- Scanners reported no findings.' : ''].join('\n');
    const audit = await runAgentForJson(project, { role: 'security', task: 'security', outputFile: '.harness/tmp/security.json', vars: { scannerResults } }, SecuritySchema);
    const findings: SecurityFinding[] = [...scan.findings, ...audit.findings.map((f) => ({ ...f, source: 'agent' as const }))];
    const failing = findings.some((f) => f.severity === 'critical' || f.severity === 'high');
    project.security = { verdict: failing ? 'fail' : 'pass', summary: `${audit.summary}\n\n${scan.notes.join(' ')}`, findings };
    await commitAll(ws, 'docs: security report');
    persist(project);
    if (!failing || gated) break;
    if (attempt >= max) throw new Error(`Security findings of high severity remain after ${max} fix attempts. See the security report.`);
    problem = findings.filter((f) => f.severity === 'critical' || f.severity === 'high').map((f) => `- [${f.severity}] ${f.title} (${f.file ?? 'n/a'}): ${f.recommendation ?? ''}`).join('\n');
  }

  const s = project.security!;
  finishStage(project, 'security', { title: `Security report: ${s.verdict.toUpperCase()}`, summary: `${s.summary}\n\n${s.findings.length} finding(s). ${s.verdict === 'fail' ? 'High-severity findings remain. Use "Request changes" to have them fixed, or approve to accept the risk.' : ''}`, artifacts: existing(ws, ['docs/security-report.md']) });
}

// ---------- small file helpers ----------

function requireFile(ws: string, rel: string, role: string): void {
  if (!fs.existsSync(path.join(ws, rel))) throw new Error(`The ${role} agent finished without writing ${rel}.`);
}

function existing(ws: string, rels: string[]): string[] {
  return rels.filter((r) => fs.existsSync(path.join(ws, r)));
}

export function listDocs(ws: string, dir = 'docs'): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    const abs = path.join(ws, rel);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith('.md')) out.push(child);
    }
  };
  walk(dir);
  return out.sort();
}

