import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RoleId, TaskId, Voice } from '../../shared/types.ts';
import { GUIDELINE_KINDS, type GuidelineEntry, type GuidelineKind } from '../../shared/guidelines.ts';
import { ROLE_INFO } from '../../shared/pipeline.ts';
import { HOME } from '../core/store.ts';

// The playbook is plain Markdown in /playbook so it can be read and edited
// without touching code: roles/ says how each agent behaves, tasks/ says
// what to do in each step.
const PLAYBOOK_DIR =
  process.env.CODEHARNESS_PLAYBOOK ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../playbook');

/** The owner's own versions of instruction files. Kept outside the program's folder, so updating the harness never overwrites them and the originals stay available. */
const OVERRIDE_DIR = path.join(HOME, 'playbook');
const SAFE_NAME = /^[\w-]{1,80}$/;

/** The text of one instruction file as the agents will get it: the owner's version if there is one, otherwise the original. */
function part(kind: GuidelineKind, name: string): string {
  const mine = path.join(OVERRIDE_DIR, kind, `${name}.md`);
  return fs.readFileSync(fs.existsSync(mine) ? mine : path.join(PLAYBOOK_DIR, kind, `${name}.md`), 'utf8');
}

const markers = (text: string) => [...new Set(text.match(/\{\{[\w:-]+\}\}/g) ?? [])];
const names = (kind: GuidelineKind) => (fs.existsSync(path.join(PLAYBOOK_DIR, kind)) ? fs.readdirSync(path.join(PLAYBOOK_DIR, kind)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort() : []);

function entry(kind: GuidelineKind, name: string): GuidelineEntry {
  const original = fs.readFileSync(path.join(PLAYBOOK_DIR, kind, `${name}.md`), 'utf8');
  const heading = /^#+\s+(.+)$/m.exec(original)?.[1]?.replace(/^(Role|Task):\s*/i, '').replace(/\{\{\w+\}\}/g, '…').trim();
  const title = kind === 'roles' && name in ROLE_INFO ? ROLE_INFO[name as RoleId].title : heading || name.replace(/^\d+-/, '').replace(/[-_]/g, ' ');
  return { kind, name, title: title.charAt(0).toUpperCase() + title.slice(1), edited: fs.existsSync(path.join(OVERRIDE_DIR, kind, `${name}.md`)) };
}

function known(kind: string, name: string): asserts kind is GuidelineKind {
  if (!(GUIDELINE_KINDS as readonly string[]).includes(kind) || !SAFE_NAME.test(name) || !fs.existsSync(path.join(PLAYBOOK_DIR, kind, `${name}.md`))) throw new Error('There is no such guideline.');
}

/** One shared passage, with the owner's edits if any, for the harness to add to an instruction itself. */
export const reference = (name: string, vars: Record<string, string> = {}) => fill(part('reference', name), vars).trim();

export const listGuidelines = (): GuidelineEntry[] => GUIDELINE_KINDS.flatMap((kind) => names(kind).map((name) => entry(kind, name)));

export function readGuideline(kind: string, name: string) {
  known(kind, name);
  const original = fs.readFileSync(path.join(PLAYBOOK_DIR, kind, `${name}.md`), 'utf8');
  return { ...entry(kind, name), text: part(kind, name), original, markers: markers(original) };
}

/**
 * Save the owner's version of one instruction file. Two things are checked,
 * because the harness depends on them: every marker of the original
 * ({{ticketId}}, {{include:tests}}, ...) is still there, since that is where
 * the harness puts the facts of the moment; and no marker was added that the
 * harness would not know how to fill.
 */
export function saveGuideline(kind: string, name: string, text: string) {
  known(kind, name);
  const clean = text.replace(/\r\n/g, '\n');
  if (clean.trim().length < 20) throw new Error('The guideline is nearly empty. To go back to the original text, use "Reset to original".');
  if (clean.length > 40_000) throw new Error('The guideline is too long (over 40,000 characters).');
  const original = fs.readFileSync(path.join(PLAYBOOK_DIR, kind, `${name}.md`), 'utf8');
  const need = markers(original);
  const have = markers(clean);
  const missing = need.filter((m) => !have.includes(m));
  if (missing.length) throw new Error(`These markers were removed, and the harness needs them to fill in the facts of the moment: ${missing.join(', ')}. Put each back where its content should appear.`);
  const extra = have.filter((m) => !need.includes(m)).filter((m) => !(m.startsWith('{{include:') && fs.existsSync(path.join(PLAYBOOK_DIR, 'reference', `${m.slice(10, -2)}.md`))));
  if (extra.length) throw new Error(`These markers are not ones the harness can fill here: ${extra.join(', ')}. Remove them or write the text out.`);
  const file = path.join(OVERRIDE_DIR, kind, `${name}.md`);
  if (clean.trim() === original.trim()) fs.rmSync(file, { force: true });
  else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, clean.endsWith('\n') ? clean : `${clean}\n`);
  }
  return readGuideline(kind, name);
}

export function resetGuideline(kind: string, name: string) {
  known(kind, name);
  fs.rmSync(path.join(OVERRIDE_DIR, kind, `${name}.md`), { force: true });
  return readGuideline(kind, name);
}

/** Shared passages kept once in playbook/reference and pulled into a role or task with {{include:name}}. */
function withReferences(text: string, depth = 0): string {
  // A shared passage may itself pull in another one. Three levels are more than is ever used, and stop a passage that names itself.
  return text.replace(/\{\{include:([\w-]+)\}\}/g, (_m, name: string) => (depth >= 3 ? '' : withReferences(part('reference', name).trim(), depth + 1)));
}

function fill(template: string, vars: Record<string, string>): string {
  // Single pass: text inserted for one placeholder is never scanned again.
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => vars[key] ?? '');
}

/** Tasks whose output file is read only by another agent, so it may be compressed too. */
const WORKING_PAPER_TASKS: ReadonlySet<TaskId> = new Set<TaskId>(['spec_business', 'spec_risk', 'spec_feasibility']);

const style = (name: string) => part('style', name).trim();

/**
 * The communication rules added to every prompt. The plain-language rule for
 * anything the product owner reads comes last and is always present, so it
 * wins over the compressed working style.
 */
export function styleBlock(task: TaskId, voice: Voice): string {
  const parts: string[] = [];
  if (voice !== 'normal') {
    parts.push(style(voice));
    if (WORKING_PAPER_TASKS.has(task)) parts.push(style('working-paper'));
  }
  parts.push(style('owner-facing'));
  return parts.join('\n\n');
}

export function buildPrompt(role: RoleId, task: TaskId, vars: Record<string, string>, voice: Voice = 'normal'): string {
  const roleText = part('roles', role);
  const taskText = part('tasks', task);
  return `${withReferences(roleText).trim()}\n\n---\n\n${fill(withReferences(taskText), vars).trim()}\n\n---\n\n# How to communicate\n\n${styleBlock(task, voice)}\n`;
}

/** A short fingerprint of the instructions a role gets for a task, so results can be compared across edits to the playbook. */
export function playbookFingerprint(role: RoleId, task: TaskId): string {
  const hash = createHash('sha256');
  for (const rel of [`roles/${role}.md`, `tasks/${task}.md`, 'style/owner-facing.md', 'style/ultracave.md', 'style/caveman.md']) {
    const [kind, file] = rel.split('/') as [GuidelineKind, string];
    const name = file.slice(0, -3);
    hash.update(fs.existsSync(path.join(PLAYBOOK_DIR, rel)) ? (kind === 'style' ? part(kind, name) : withReferences(part(kind, name))) : '');
  }
  return `#${hash.digest('hex').slice(0, 6)}`;
}

export interface Persona {
  name: string;
  text: string;
}

/**
 * The kinds of people the persona tester plays, one Markdown file each in
 * playbook/personas. Add a file to add a persona; delete one to drop it.
 */
export function loadPersonas(): Persona[] {
  const dir = path.join(PLAYBOOK_DIR, 'personas');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const text = part('personas', f.slice(0, -3)).trim();
      const name = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? f.replace(/^\d+-/, '').replace(/\.md$/, '');
      return { name, text };
    });
}
