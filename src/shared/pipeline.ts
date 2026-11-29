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
  ideas: {
    id: 'ideas',
    title: 'Ideas',
    role: 'analyst',
    plain: 'With the specification drafted, the analyst suggests further things the product could do. You sort each one: build it now, keep it for a later version, or drop it. Then you approve the final specification.',
  },
  architecture: {
    id: 'architecture',
    title: 'Architect',
    role: 'architect',
    plain: 'A UX designer describes how people will use the product, then an architect picks the technology, splits the system into modules, and records each big decision with its trade-offs.',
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
    role: 'backend',
    plain: 'For each ticket: a QA engineer turns the examples into acceptance tests, the right developer (backend, frontend or DevOps) makes them pass, automated checks run, then a reviewer reads the change.',
  },
  improve: {
    id: 'improve',
    title: 'Improve',
    role: 'architect',
    plain: 'With everything built, the architect looks at the code as a whole and proposes changes that make it simpler to work on without changing what it does. You choose which to carry out.',
  },
  verify: {
    id: 'verify',
    title: 'Test',
    role: 'persona_tester',
    plain: 'Testers use the finished product the way different people would (an administrator, a power user, an everyday user, a newcomer, someone relying on a keyboard), and a UX tester checks it against the design.',
  },
  security: {
    id: 'security',
    title: 'Secure',
    role: 'security',
    plain: 'Scanners look for leaked secrets and vulnerable dependencies, a security auditor reads the code for weaknesses, and a penetration tester attacks a running copy of the product.',
  },
  document: {
    id: 'document',
    title: 'Document',
    role: 'writer',
    plain: 'A technical writer writes a guide for each kind of reader: the people who use the product, the people who run it, and the developers who will maintain it. A second agent then follows the guides step by step to check they work.',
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
    plain: 'You approve the specification, the architecture, which code improvements to make, and the security report. Everything else runs on its own.',
  },
  autonomous: {
    title: 'Mostly autonomous',
    plain: 'After the interview the team runs to the end and only stops if something is blocked.',
  },
};

export const ROLE_INFO: Record<RoleId, { title: string; plain: string; group: string }> = {
  analyst: { title: 'Product analyst', group: 'Define', plain: 'Interviews you, writes the brief and the specification.' },
  ux_designer: { title: 'UX designer', group: 'Define', plain: 'Designs how people move through the product: flows, screens, wording, accessibility.' },
  architect: { title: 'Architect', group: 'Define', plain: 'Chooses the stack, designs modules, records decisions.' },
  planner: { title: 'Planner', group: 'Define', plain: 'Breaks the specification into small tickets and assigns each to the right kind of developer.' },
  tester: { title: 'QA engineer', group: 'Build', plain: 'Challenges the specification for edge cases, and writes the acceptance tests before any code exists.' },
  backend: { title: 'Backend developer', group: 'Build', plain: 'Builds data, business rules, APIs and integrations.' },
  frontend: { title: 'Frontend developer', group: 'Build', plain: 'Builds what people see and touch, following the UX design.' },
  devops: { title: 'DevOps engineer', group: 'Build', plain: 'Builds the pipeline around the code: build scripts, automated checks, containers, environment configuration.' },
  reviewer: { title: 'Code reviewer', group: 'Build', plain: 'Reviews each change with fresh eyes. Best on a different model than the developers.' },
  persona_tester: { title: 'Persona tester', group: 'Test', plain: 'Uses the finished product as different kinds of people would. Plays each persona in the playbook in turn.' },
  ux_tester: { title: 'UX tester', group: 'Test', plain: 'Checks the finished product against the UX design and usability and accessibility basics.' },
  security: { title: 'Security auditor', group: 'Secure', plain: 'Reads the code, configuration and dependencies for weaknesses. Also acts as the second reviewer on sensitive tickets, so give it a different model from the code reviewer.' },
  writer: { title: 'Technical writer', group: 'Document', plain: 'Writes the user guide, the administrator guide and the developer guide from the finished product.' },
  advisor: { title: 'Advisor to the product owner', group: 'Advise', plain: 'Explains where the project stands, lays out your options and recommends one, in the chat next to each project. Give it your most capable model.' },
  pentester: { title: 'Penetration tester', group: 'Secure', plain: 'Attacks a running copy of the product on this computer to prove which weaknesses are real.' },
};

export type GateKind = Exclude<StageId, 'build' | 'done'> | 'ticket';

const GATES: Record<Autonomy, ReadonlySet<GateKind>> = {
  every_stage: new Set<GateKind>(['discover', 'ideas', 'architecture', 'plan', 'ticket', 'improve', 'verify', 'security', 'document']),
  key_decisions: new Set<GateKind>(['ideas', 'architecture', 'improve', 'security']),
  autonomous: new Set<GateKind>(),
};

/** Does the product owner have to approve this step at this autonomy level? */
export function gateRequired(autonomy: Autonomy, kind: GateKind): boolean {
  return GATES[autonomy].has(kind);
}

export function nextStage(stage: StageId): StageId {
  const order: StageId[] = ['discover', 'spec', 'ideas', 'architecture', 'plan', 'build', 'improve', 'verify', 'security', 'document', 'done'];
  const i = order.indexOf(stage);
  return order[Math.min(i + 1, order.length - 1)]!;
}

/** Stops that apply at every autonomy level. */
export const HARD_STOPS: string[] = [
  'Further ideas for the product: only you decide what is added, kept for later or dropped.',
  'An agent asks to change the approved specification or its acceptance tests.',
  'A ticket touches login, permissions, payments or personal data.',
  'A ticket changes a dependency file, or an agent asks to add a package or external service.',
  'The security audit or penetration test reports a critical or high finding.',
  'Testers find serious problems that automatic fixes did not resolve.',
  'Following the documentation still fails after it was corrected.',
];
