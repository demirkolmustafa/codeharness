import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountState, Project, Settings } from '../../shared/types.ts';

// All harness state lives outside the project workspaces, so switching git
// branches inside a workspace can never roll the harness state back.
export const HOME = process.env.CODEHARNESS_HOME ?? path.join(os.homedir(), '.codeharness');
export const WORKSPACES_DIR = process.env.CODEHARNESS_WORKSPACES ?? path.join(os.homedir(), 'codeharness-projects');

const projectsDir = () => path.join(HOME, 'projects');
const projectDir = (id: string) => path.join(projectsDir(), id);
const settingsFile = () => path.join(HOME, 'settings.json');

function writeJsonAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

const ID_RE = /^[a-z0-9-]{1,80}$/;
export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}

export function saveProject(project: Project): void {
  writeJsonAtomic(path.join(projectDir(project.id), 'project.json'), project);
}

export function loadProject(id: string): Project | undefined {
  if (!isValidId(id)) return undefined;
  const project = readJson<Project>(path.join(projectDir(id), 'project.json'));
  if (!project) return undefined;
  // Fill in fields that projects created by earlier versions do not have.
  project.clarify ??= project.questions?.some((q) => q.answer !== undefined) ? { discoverDone: true, specDraftsDone: true, specDone: true } : {};
  project.examples ??= [];
  project.questions = (project.questions ?? []).map((q) => ({ ...q, round: q.round ?? 1, stage: q.stage ?? 'discover' }));
  project.tickets = (project.tickets ?? []).map((t) => ({ ...t, examples: t.examples ?? [], allowedPaths: t.allowedPaths ?? [], sensitive: t.sensitive ?? false, discipline: t.discipline ?? 'backend' }));
  for (const r of project.runs ?? []) if ((r.role as string) === 'implementer') r.role = 'backend';
  return project;
}

export function listProjects(): Project[] {
  if (!fs.existsSync(projectsDir())) return [];
  return fs
    .readdirSync(projectsDir())
    .map((id) => loadProject(id))
    .filter((p): p is Project => p !== undefined)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function runLogPath(projectId: string, runId: string): string {
  return path.join(projectDir(projectId), 'runs', `${runId}.log`);
}

export function appendRunLog(projectId: string, runId: string, chunk: string): void {
  const file = runLogPath(projectId, runId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, chunk);
}

export function readRunLog(projectId: string, runId: string): string {
  if (!isValidId(projectId) || !isValidId(runId)) return '';
  try {
    return fs.readFileSync(runLogPath(projectId, runId), 'utf8');
  } catch {
    return '';
  }
}

export function loadStoredSettings(): Settings | undefined {
  return readJson<Settings>(settingsFile());
}

export function saveSettings(settings: Settings): void {
  writeJsonAtomic(settingsFile(), settings);
}

const accountsFile = () => path.join(HOME, 'accounts.json');

export function loadAccounts(): Record<string, AccountState> {
  return readJson<Record<string, AccountState>>(accountsFile()) ?? {};
}

export function saveAccounts(accounts: Record<string, AccountState>): void {
  writeJsonAtomic(accountsFile(), accounts);
}

/** Where a project's commits are checked out, clean, to be verified. Outside the workspace on purpose. */
let verifyCounter = 0;
/** A fresh folder for each check, so several checks can run at the same time. */
export function verifyDir(projectId: string): string {
  return path.join(projectDir(projectId), 'verify', `${process.pid}-${verifyCounter++}`);
}

/** Where one piece of parallel work (a ticket, a tester) has its own copy of the code. Outside the workspace on purpose. */
/** Where pictures of the product taken for a ticket are kept. */
/** Pictures an agent took with its browser during one run. */
export function shotsDir(projectId: string, runId: string): string {
  return path.join(projectDir(projectId), 'runs', `${runId}-shots`);
}

/** Where the guard on an agent's browser writes down where that browser went during one run. */
export function visitsFile(projectId: string, runId: string): string {
  return path.join(projectDir(projectId), 'runs', `${runId}-visits.jsonl`);
}

/** The project's keys for outside services. Its own file, readable only by the owner's user account. */
export function secretsFile(projectId: string): string {
  return path.join(projectDir(projectId), 'secrets.json');
}

export function screensDir(projectId: string, ticketId: string): string {
  return path.join(projectDir(projectId), 'screens', ticketId.toLowerCase().replace(/[^a-z0-9-]+/g, '-'));
}

export function workDir(projectId: string, name: string): string {
  return path.join(projectDir(projectId), 'work', name.toLowerCase().replace(/[^a-z0-9-]+/g, '-'));
}

export interface JournalEntry {
  at: string;
  /** Ties an intent to its result. */
  id: string;
  phase: 'intent' | 'result';
  action: 'agent_run' | 'merge';
  [detail: string]: unknown;
}

const journalFile = (projectId: string) => path.join(projectDir(projectId), 'journal.jsonl');

/**
 * Append-only record of what the harness was about to do and how it ended.
 * An intent with no result is something that was interrupted; on restart the
 * harness looks at the real state before deciding what to do about it.
 */
export function journal(projectId: string, entry: Omit<JournalEntry, 'at'>): void {
  fs.mkdirSync(projectDir(projectId), { recursive: true });
  fs.appendFileSync(journalFile(projectId), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

export function readJournal(projectId: string): JournalEntry[] {
  try {
    return fs.readFileSync(journalFile(projectId), 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as JournalEntry]; } catch { return []; } });
  } catch {
    return [];
  }
}

/** Intents that never got a result. */
export function unfinished(projectId: string): JournalEntry[] {
  const entries = readJournal(projectId);
  const finished = new Set(entries.filter((e) => e.phase === 'result').map((e) => e.id));
  return entries.filter((e) => e.phase === 'intent' && !finished.has(e.id));
}
