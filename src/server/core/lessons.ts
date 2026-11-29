import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './store.ts';

// Lessons the owner chose to carry into every project. They are plain
// sentences in one file, so they can be read, edited and deleted by hand.

export interface GlobalLesson {
  id: string;
  text: string;
  /** The project it was learned on. */
  from: string;
  at: string;
}

const file = () => path.join(HOME, 'lessons.json');

export function loadGlobalLessons(): GlobalLesson[] {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8')) as GlobalLesson[];
    return Array.isArray(data) ? data.filter((l) => typeof l?.text === 'string') : [];
  } catch {
    return [];
  }
}

function save(lessons: GlobalLesson[]): void {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(lessons.slice(-50), null, 2));
}

export function addGlobalLesson(text: string, from: string): GlobalLesson[] {
  const all = loadGlobalLessons();
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (clean && !all.some((l) => l.text === clean)) all.push({ id: `G${Date.now().toString(36)}`, text: clean, from, at: new Date().toISOString() });
  save(all);
  return all;
}

export function removeGlobalLesson(id: string): GlobalLesson[] {
  const all = loadGlobalLessons().filter((l) => l.id !== id);
  save(all);
  return all;
}
