import fs from 'node:fs';
import path from 'node:path';
import { HOME, isValidId, secretsFile, WORKSPACES_DIR } from './store.ts';

// A project's keys for the outside services its product uses.
//
// The owner types a key into a locked field on the project's page. It is kept
// in the project's own file, readable only by the owner's user account. It is
// never sent back to the browser, never put into a prompt, and never handed to
// the agents that write the code. It is given, as a file to start the product
// with, to the two steps whose job is to try the real thing: the first look
// and the check of the finished product.
//
// Three things keep it from spreading:
//  - everything those agents print or write for the owner is searched for the
//    exact value, which is replaced by the key's name;
//  - before the harness saves any work into the project's history, files that
//    contain the exact value have it taken out, and the owner is told;
//  - the file handed to the agent is deleted when the agent finishes.
//
// This is a plain file, not an encrypted store: any program running as the
// same user can read it, exactly like the sign-in files of the agent tools.

interface Stored {
  value: string;
  at: string;
}
interface Leak {
  at: string;
  name: string;
  file: string;
}

const NAME = /^[A-Z][A-Z0-9_]{1,60}$/;
/** Names that would change how programs behave if set, and so can never be a key's name. */
const RESERVED = /^(PATH|HOME|SHELL|USER|LOGNAME|PWD|OLDPWD|TMPDIR|TEMP|TMP|LANG|TERM|IFS|ENV|BASH_ENV|PS[0-9]|PROMPT_COMMAND|PORT|HOST|NODE_OPTIONS|NODE_PATH|LD_.*|DYLD_.*|GIT_.*|NPM_CONFIG_.*|PYTHON(PATH|STARTUP|HOME)|RUBYOPT|PERL5OPT|JAVA_TOOL_OPTIONS|CODEHARNESS_.*|CLAUDE_.*|CODEX_.*)$/;
export const isKeyName = (name: string): boolean => NAME.test(name) && !RESERVED.test(name);
/** Shorter than this, a value could turn up in ordinary text by chance, and could not be searched for and taken out safely. */
const MIN_LENGTH = 8;

const leaksFile = (projectId: string) => path.join(path.dirname(secretsFile(projectId)), 'key-leaks.json');

function read(projectId: string): Record<string, Stored> {
  if (!isValidId(projectId)) return {};
  try {
    return JSON.parse(fs.readFileSync(secretsFile(projectId), 'utf8')) as Record<string, Stored>;
  } catch {
    return {};
  }
}

function write(projectId: string, data: Record<string, Stored>): void {
  const file = secretsFile(projectId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

export interface KeyStatus {
  name: string;
  set: boolean;
  /** The last characters of a long key, so the owner can tell which one they stored. Never the key. */
  ending?: string;
  at?: string;
}

/** What the browser may know about the stored keys: their names, and that they are there. */
export function keyStatuses(projectId: string, names: string[] = []): KeyStatus[] {
  const data = read(projectId);
  return [...new Set([...names, ...Object.keys(data)])].map((name) => {
    const s = data[name];
    return { name, set: !!s, ending: s && s.value.length >= 20 ? s.value.slice(-4) : undefined, at: s?.at };
  });
}

export function setKey(projectId: string, name: string, raw: string): void {
  if (!isKeyName(name)) throw new Error('A key\'s name is written in capital letters, digits and underscores, such as MAPS_API_KEY, and must not be a name the computer itself uses.');
  const value = raw.trim();
  if (value.length < MIN_LENGTH) throw new Error(`That does not look like a key: a key has at least ${MIN_LENGTH} characters.`);
  if (value.length > 4000) throw new Error('That does not look like a key: it is too long.');
  if (/[\r\n\0]/.test(value)) throw new Error('A key must be one line of text. If yours is a file with several lines, tell the team: the product needs to read it from a file instead.');
  const data = read(projectId);
  data[name] = { value, at: new Date().toISOString() };
  write(projectId, data);
}

export function removeKey(projectId: string, name: string): void {
  const data = read(projectId);
  delete data[name];
  write(projectId, data);
}

/** The names of the keys that are stored. */
export const keyNames = (projectId: string): string[] => Object.keys(read(projectId));

/** A file the product can be started with: one `export NAME='value'` per key. For the server only. */
export function keysFile(projectId: string, names?: string[]): string {
  const data = read(projectId);
  return Object.entries(data)
    .filter(([name]) => !names || names.includes(name))
    .map(([name, s]) => `export ${name}='${s.value.replace(/'/g, `'\\''`)}'\n`)
    .join('');
}

type Secret = [name: string, value: string];
interface Stretch {
  from: number;
  to: number;
  names: string[];
}

/** The stored keys that can be searched for, as name and value. */
const secretsOf = (projectId: string): Secret[] => Object.entries(read(projectId)).filter(([, s]) => s.value.length >= MIN_LENGTH).map(([name, s]) => [name, s.value]);

/**
 * Where the keys are: every stretch that belongs to one of them. Keys that
 * overlap, or of which one begins like another, are joined into one stretch,
 * so that no part of any key is left standing beside the place of another.
 */
function stretches(indexOf: (value: string, from: number) => number, lengthOf: (value: string) => number, secrets: Secret[]): Stretch[] {
  const found: { from: number; to: number; name: string }[] = [];
  for (const [name, value] of secrets) {
    for (let at = indexOf(value, 0); at !== -1; at = indexOf(value, at + 1)) found.push({ from: at, to: at + lengthOf(value), name });
  }
  found.sort((x, y) => x.from - y.from || y.to - x.to);
  const joined: Stretch[] = [];
  for (const f of found) {
    const last = joined.at(-1);
    if (!last || f.from >= last.to) joined.push({ from: f.from, to: f.to, names: [f.name] });
    else if (f.to > last.to) {
      last.to = f.to;
      last.names.push(f.name);
    }
  }
  return joined;
}

const inText = (value: string, secrets: Secret[]) => stretches((v, from) => value.indexOf(v, from), (v) => v.length, secrets);

function maskText(value: string, secrets: Secret[]): string {
  const found = inText(value, secrets);
  if (found.length === 0) return value;
  let out = '';
  let at = 0;
  for (const s of found) {
    out += value.slice(at, s.from) + s.names.map((n) => `<key ${n}>`).join('');
    at = s.to;
  }
  return out + value.slice(at);
}

/**
 * Takes the project's keys out of text. Output arrives in pieces, and a key
 * can be cut in two by the edge of a piece, so the end of each piece is held
 * back until enough has arrived to be sure no key begins in it.
 */
export function scrubber(projectId: string): { text: (value: string) => string; feed: (chunk: string) => string; end: () => string } {
  const secrets = secretsOf(projectId);
  const text = (value: string) => maskText(value, secrets);
  if (secrets.length === 0) return { text, feed: (chunk) => chunk, end: () => '' };
  const longest = Math.max(...secrets.map(([, value]) => value.length));
  let raw = '';
  return {
    text,
    feed(chunk) {
      raw += chunk;
      // A key that begins before this point has arrived completely. One that begins after it may not have.
      const limit = raw.length - (longest - 1);
      if (limit <= 0) return '';
      // A stretch that reaches past that point may still grow, by a key that overlaps its end: it is kept whole for later.
      const open = inText(raw, secrets).find((s) => s.from < limit && s.to > limit);
      const cut = open ? open.from : limit;
      const out = text(raw.slice(0, cut));
      raw = raw.slice(cut);
      return out;
    },
    end() {
      const rest = text(raw);
      raw = '';
      return rest;
    },
  };
}

/** Which project a working folder belongs to: its workspace, or one of its copies under the harness's own data. */
function projectOf(cwd: string): string | undefined {
  for (const root of [WORKSPACES_DIR, path.join(HOME, 'projects')]) {
    const rel = path.relative(root, path.resolve(cwd));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep)[0];
  }
  return undefined;
}

/**
 * Called before work is saved into a project's history. If a file about to be
 * saved contains one of the project's keys, the key is taken out of the file
 * and the owner is told. Returns the files it changed.
 */
export function stripKeys(cwd: string, files: string[]): string[] {
  const projectId = projectOf(cwd);
  if (!projectId) return [];
  const secrets = secretsOf(projectId);
  if (secrets.length === 0) return [];
  const changed: string[] = [];
  const found: Leak[] = [];
  for (const rel of files) {
    const abs = path.join(cwd, rel);
    let content: Buffer;
    try {
      const stat = fs.lstatSync(abs);
      if (!stat.isFile() || stat.size > 2_000_000) continue;
      content = fs.readFileSync(abs);
    } catch {
      continue;
    }
    // Worked out on the file's bytes, so that a file that is not text keeps everything else it holds.
    const where = stretches((v, from) => content.indexOf(v, from, 'utf8'), (v) => Buffer.byteLength(v), secrets);
    if (where.length === 0) continue;
    const parts: Buffer[] = [];
    let at = 0;
    for (const s of where) {
      parts.push(content.subarray(at, s.from), Buffer.from(s.names.map((n) => `KEY_REMOVED_BY_THE_HARNESS_${n}`).join('_')));
      at = s.to;
    }
    parts.push(content.subarray(at));
    fs.writeFileSync(abs, Buffer.concat(parts));
    changed.push(rel);
    for (const name of new Set(where.flatMap((s) => s.names))) found.push({ at: new Date().toISOString(), name, file: rel });
  }
  if (found.length) {
    const file = leaksFile(projectId);
    let earlier: Leak[] = [];
    try {
      earlier = JSON.parse(fs.readFileSync(file, 'utf8')) as Leak[];
    } catch {
      // the first one
    }
    fs.writeFileSync(file, JSON.stringify([...earlier, ...found].slice(-40), null, 2), { mode: 0o600 });
  }
  return changed;
}

/** Times an agent wrote a key into a file, and the harness took it out again. */
export function keyLeaks(projectId: string): Leak[] {
  try {
    return JSON.parse(fs.readFileSync(leaksFile(projectId), 'utf8')) as Leak[];
  } catch {
    return [];
  }
}
