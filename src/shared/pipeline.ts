import type { Autonomy, RoleId, StageId } from './types.ts';

export interface StageInfo {
  id: StageId;
  title: string;
  role: RoleId | null;
  /** Plain-language explanation shown to the product owner. */
  plain: string;
}

export const STAGE_INFO: Record<StageId, StageInfo> = {
  discover: {
    id: 'discover',
    title: 'Discover',
    role: 'analyst',
    plain: 'An analyst interviews you about your idea so the team builds what you actually want. Output: a one-page product brief.',
  },
  spec: {
    id: 'spec',
    title: 'Specify',
    role: 'analyst',
    plain: 'Three agents look at your brief from three angles (what the business needs, what could go wrong, what is feasible) and agree on concrete examples of correct behaviour. Once you approve, the examples are frozen.',
  },
  architecture: {
    id: 'architecture',
    title: 'Architect',
    role: 'architect',
    plain: 'An architect picks the technology, splits the system into modules, and records each big decision with its trade-offs.',
  },
  plan: {
    id: 'plan',
    title: 'Plan',
    role: 'planner',
    plain: 'The work is cut into small tickets. Each ticket delivers one thin, working slice and lists what it depends on.',
  },
  build: {
    id: 'build',
    title: 'Build',
    role: 'implementer',
    plain: 'For each ticket: a tester agent turns the examples into acceptance tests, a developer agent makes them pass, automated checks run, then a reviewer reads the change.',
  },
  security: {
    id: 'security',
    title: 'Secure',
    role: 'security',
    plain: 'Scanners look for leaked secrets and vulnerable dependencies, then a security agent audits the code and writes a report.',
  },
  done: {
    id: 'done',
    title: 'Done',
    role: null,
    plain: 'Everything is merged into the main branch of the project folder.',
  },
};

export const AUTONOMY_INFO: Record<Autonomy, { title: string; plain: string }> = {
  every_stage: {
    title: 'Approve every stage',
    plain: 'The team stops after every stage and every ticket and waits for your approval. Slowest, safest, best for learning.',
  },
  key_decisions: {
    title: 'Key decisions only',
    plain: 'You approve the specification, the architecture and the security report. Everything else runs on its own.',
  },
  autonomous: {
    title: 'Mostly autonomous',
    plain: 'After the interview the team runs to the end and only stops if something is blocked.',
  },
};

export const ROLE_INFO: Record<RoleId, { title: string; plain: string }> = {
  analyst: { title: 'Product analyst', plain: 'Interviews you, writes the brief and the specification.' },
  tester: { title: 'Tester', plain: 'Challenges the specification for edge cases, and writes the acceptance tests before any code exists.' },
  architect: { title: 'Architect', plain: 'Chooses the stack, designs modules, records decisions.' },
  planner: { title: 'Planner', plain: 'Breaks the specification into small tickets.' },
  implementer: { title: 'Developer', plain: 'Writes tests and code for each ticket.' },
  reviewer: { title: 'Code reviewer', plain: 'Reviews each change with fresh eyes. Best on a different model than the developer.' },
  security: { title: 'Security auditor', plain: 'Audits the finished code for vulnerabilities.' },
};

export type GateKind = Exclude<StageId, 'build' | 'done'> | 'ticket';

const GATES: Record<Autonomy, ReadonlySet<GateKind>> = {
  every_stage: new Set<GateKind>(['discover', 'spec', 'architecture', 'plan', 'ticket', 'security']),
  key_decisions: new Set<GateKind>(['spec', 'architecture', 'security']),
  autonomous: new Set<GateKind>(),
};

/** Does the product owner have to approve this step at this autonomy level? */
export function gateRequired(autonomy: Autonomy, kind: GateKind): boolean {
  return GATES[autonomy].has(kind);
}

export function nextStage(stage: StageId): StageId {
  const order: StageId[] = ['discover', 'spec', 'architecture', 'plan', 'build', 'security', 'done'];
  const i = order.indexOf(stage);
  return order[Math.min(i + 1, order.length - 1)]!;
}

/** Stops that apply at every autonomy level. */
export const HARD_STOPS: string[] = [
  'An agent asks to change the approved specification or its acceptance tests.',
  'A ticket touches login, permissions, payments or personal data.',
  'A ticket changes a dependency file, or an agent asks to add a package or external service.',
  'The security audit reports a critical or high finding.',
];
