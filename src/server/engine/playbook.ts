import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RoleId, TaskId, Voice } from '../../shared/types.ts';

// The playbook is plain Markdown in /playbook so it can be read and edited
// without touching code: roles/ says how each agent behaves, tasks/ says
// what to do in each step.
const PLAYBOOK_DIR =
  process.env.CODEHARNESS_PLAYBOOK ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../playbook');

/** Shared passages kept once in playbook/reference and pulled into a role or task with {{include:name}}. */
function withReferences(text: string): string {
  return text.replace(/\{\{include:([\w-]+)\}\}/g, (_m, name: string) => fs.readFileSync(path.join(PLAYBOOK_DIR, 'reference', `${name}.md`), 'utf8').trim());
}

function fill(template: string, vars: Record<string, string>): string {
  // Single pass: text inserted for one placeholder is never scanned again.
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => vars[key] ?? '');
}

/** Tasks whose output file is read only by another agent, so it may be compressed too. */
const WORKING_PAPER_TASKS: ReadonlySet<TaskId> = new Set<TaskId>(['spec_business', 'spec_risk', 'spec_feasibility']);

const style = (name: string) => fs.readFileSync(path.join(PLAYBOOK_DIR, 'style', `${name}.md`), 'utf8').trim();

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
  const roleText = fs.readFileSync(path.join(PLAYBOOK_DIR, 'roles', `${role}.md`), 'utf8');
  const taskText = fs.readFileSync(path.join(PLAYBOOK_DIR, 'tasks', `${task}.md`), 'utf8');
  return `${withReferences(roleText).trim()}\n\n---\n\n${fill(withReferences(taskText), vars).trim()}\n\n---\n\n# How to communicate\n\n${styleBlock(task, voice)}\n`;
}

/** A short fingerprint of the instructions a role gets for a task, so results can be compared across edits to the playbook. */
export function playbookFingerprint(role: RoleId, task: TaskId): string {
  const hash = createHash('sha256');
  for (const rel of [`roles/${role}.md`, `tasks/${task}.md`, 'style/owner-facing.md', 'style/ultracave.md', 'style/caveman.md']) {
    const file = path.join(PLAYBOOK_DIR, rel);
    hash.update(fs.existsSync(file) ? (rel.startsWith('style/') ? fs.readFileSync(file) : withReferences(fs.readFileSync(file, 'utf8'))) : '');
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
      const text = fs.readFileSync(path.join(dir, f), 'utf8').trim();
      const name = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? f.replace(/^\d+-/, '').replace(/\.md$/, '');
      return { name, text };
    });
}
