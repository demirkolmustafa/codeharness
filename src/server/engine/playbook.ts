import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RoleId, TaskId } from '../../shared/types.ts';

// The playbook is plain Markdown in /playbook so it can be read and edited
// without touching code: roles/ says how each agent behaves, tasks/ says
// what to do in each step.
const PLAYBOOK_DIR =
  process.env.CODEHARNESS_PLAYBOOK ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../playbook');

function fill(template: string, vars: Record<string, string>): string {
  // Single pass: text inserted for one placeholder is never scanned again.
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => vars[key] ?? '');
}

export function buildPrompt(role: RoleId, task: TaskId, vars: Record<string, string>): string {
  const roleText = fs.readFileSync(path.join(PLAYBOOK_DIR, 'roles', `${role}.md`), 'utf8');
  const taskText = fs.readFileSync(path.join(PLAYBOOK_DIR, 'tasks', `${task}.md`), 'utf8');
  return `${roleText.trim()}\n\n---\n\n${fill(taskText, vars).trim()}\n`;
}
