import fs from 'node:fs';
import path from 'node:path';
import { runProcess } from '../agents/process.ts';

/** A lock file this old belongs to a git process that is gone: the harness's own git commands finish in seconds. */
const STALE_LOCK_MS = 30_000;
const LOCKED = /Unable to create '([^']+\.lock)': File exists/;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Git lets one process at a time change a repository, and marks that with a
 * lock file. Two things go wrong with it. Another process (a coding tool
 * looking at the files) may hold it for a moment: then waiting is enough. Or a
 * git process was killed, for example when the harness was restarted mid-step,
 * and left its lock behind: then every later command fails, for ever, until the
 * file is removed. Both are the harness's business, never the product owner's.
 */
async function git(cwd: string, args: string[], allowFail = false): Promise<string> {
  let res = await runProcess('git', args, { cwd, timeoutMs: 120_000 });
  for (let attempt = 0; res.exitCode !== 0 && attempt < 8; attempt++) {
    const lock = LOCKED.exec(res.output)?.[1];
    if (!lock) break;
    let age = 0;
    try {
      age = Date.now() - fs.statSync(lock).mtimeMs;
    } catch {
      // the lock went away by itself: just try again
    }
    if (age > STALE_LOCK_MS) fs.rmSync(lock, { force: true });
    else await pause(250 * (attempt + 1));
    res = await runProcess('git', args, { cwd, timeoutMs: 120_000 });
  }
  if (res.exitCode !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} failed:\n${res.output.slice(-2000)}`);
  return res.output;
}

/**
 * Remove lock files left in a repository by git processes that no longer
 * exist. Only for a moment when the harness knows nothing of its own is
 * running there, such as when it starts.
 */
export function clearLocks(cwd: string): string[] {
  const removed: string[] = [];
  const gitDir = path.join(cwd, '.git');
  const candidates = [path.join(gitDir, 'index.lock'), path.join(gitDir, 'HEAD.lock')];
  try {
    for (const w of fs.readdirSync(path.join(gitDir, 'worktrees'))) candidates.push(path.join(gitDir, 'worktrees', w, 'index.lock'), path.join(gitDir, 'worktrees', w, 'HEAD.lock'));
  } catch {
    // no other working copies
  }
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    fs.rmSync(file, { force: true });
    removed.push(file);
  }
  return removed;
}

export async function initWorkspace(cwd: string): Promise<void> {
  fs.mkdirSync(cwd, { recursive: true });
  if (!fs.existsSync(path.join(cwd, '.git'))) {
    await git(cwd, ['init', '-b', 'main']);
    await git(cwd, ['config', 'user.name', 'CodeHarness']);
    await git(cwd, ['config', 'user.email', 'codeharness@localhost']);
    await git(cwd, ['config', 'commit.gpgsign', 'false']);
  }
  fs.mkdirSync(path.join(cwd, '.harness', 'tmp'), { recursive: true });
  await protectScratch(cwd);
  const ignore = path.join(cwd, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '.harness/tmp/\nnode_modules/\n.env\n.env.*\n');
  await commitAll(cwd, 'chore: initialise project');
}

/** The harness's own working folder inside a project: instructions for agents, their result files, handoffs, logs. */
export const SCRATCH = '.harness/tmp/';

/**
 * Keep the harness's working folder out of git in a way no agent can undo.
 * The project's .gitignore is the project's own file, and an architect or
 * developer may rewrite it for the chosen stack. So the exclusion is also
 * written into git's private exclude file, which is not part of the project,
 * and anything from that folder that was committed earlier is taken out of
 * git again (the files themselves stay).
 */
export async function protectScratch(cwd: string): Promise<void> {
  const common = (await git(cwd, ['rev-parse', '--git-common-dir'])).trim();
  const file = path.resolve(cwd, common, 'info', 'exclude');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!current.split('\n').some((l) => l.trim() === SCRATCH)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${current.replace(/\n*$/, '\n')}# CodeHarness working files\n${SCRATCH}\n`);
  }
  await git(cwd, ['rm', '-r', '--cached', '--quiet', '--ignore-unmatch', SCRATCH], true);
}

let beforeCommit: ((cwd: string, files: string[]) => string[]) | undefined;
/** Something that looks at the files about to be saved and may change them first. Used to keep the owner's keys out of the history. */
export const onBeforeCommit = (hook: typeof beforeCommit): void => { beforeCommit = hook; };

/** Stage everything and commit. Returns false when there was nothing to commit. */
export async function commitAll(cwd: string, message: string): Promise<boolean> {
  await git(cwd, ['add', '-A']);
  const status = await git(cwd, ['status', '--porcelain']);
  if (status.trim() === '') return false;
  if (beforeCommit) {
    const files = (await git(cwd, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])).split('\0').filter(Boolean);
    if (beforeCommit(cwd, files).length > 0) {
      await git(cwd, ['add', '-A']);
      if ((await git(cwd, ['status', '--porcelain'])).trim() === '') return false;
    }
  }
  await git(cwd, ['commit', '-m', message]);
  return true;
}

/** Drop everything not yet committed: tracked files go back to the last commit, new files are removed. Ignored files stay. */
export async function discardChanges(cwd: string): Promise<void> {
  await git(cwd, ['reset', '--hard', 'HEAD']);
  await git(cwd, ['clean', '-fd']);
}

export async function checkoutMain(cwd: string): Promise<void> {
  await git(cwd, ['checkout', 'main']);
}

export async function checkoutBranch(cwd: string, branch: string): Promise<void> {
  const exists = (await git(cwd, ['branch', '--list', branch])).trim() !== '';
  await git(cwd, exists ? ['checkout', branch] : ['checkout', '-b', branch, 'main']);
}

export async function mergeIntoMain(cwd: string, branch: string, message: string): Promise<void> {
  await git(cwd, ['checkout', 'main']);
  await git(cwd, ['merge', '--no-ff', branch, '-m', message]);
}

export async function hasDiffFromMain(cwd: string): Promise<boolean> {
  return (await git(cwd, ['diff', '--stat', 'main...HEAD'])).trim() !== '';
}

export async function headSha(cwd: string): Promise<string> {
  return (await git(cwd, ['rev-parse', 'HEAD'])).trim();
}

/**
 * Agents are told not to commit. If one does anyway, undo the commit but keep
 * its changes in the working tree, so the path rule still gets to inspect them.
 */
export async function uncommitTo(cwd: string, sha: string): Promise<boolean> {
  if ((await headSha(cwd)) === sha) return false;
  await git(cwd, ['reset', '--soft', sha]);
  return true;
}

export async function mergeMainIntoCurrent(cwd: string): Promise<void> {
  await git(cwd, ['merge', '--no-edit', 'main']);
}

export async function changedFilesFromMain(cwd: string): Promise<string[]> {
  return (await git(cwd, ['diff', '--name-only', 'main...HEAD'])).split('\n').filter(Boolean);
}

export async function shaOf(cwd: string, ref: string): Promise<string> {
  return (await git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`])).trim();
}

/** Fingerprint of a commit's content. Two commits with the same files have the same tree id. */
export async function treeOf(cwd: string, ref: string): Promise<string> {
  return (await git(cwd, ['rev-parse', '--verify', `${ref}^{tree}`])).trim();
}

// Git keeps one shared list of working copies per repository. Adding and
// removing them from several agents at once can collide, so those few
// bookkeeping commands go through one queue per repository. The agents' own
// work (editing, committing in their own copy) is not queued.
const queues = new Map<string, Promise<unknown>>();
function queued<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(cwd) ?? Promise.resolve()).then(fn, fn);
  queues.set(cwd, next.catch(() => undefined));
  return next;
}

async function forget(cwd: string, dir: string): Promise<void> {
  await git(cwd, ['worktree', 'remove', '--force', dir], true);
  fs.rmSync(dir, { recursive: true, force: true });
  await git(cwd, ['worktree', 'prune'], true);
}

/**
 * Check a commit out into an empty folder: exactly the committed files and
 * nothing else. Whatever the agent left lying around in the workspace
 * (installed packages, untracked files, caches) is not there.
 */
export function checkoutClean(cwd: string, sha: string, dir: string): Promise<void> {
  return queued(cwd, async () => {
    await forget(cwd, dir);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await git(cwd, ['worktree', 'add', '--detach', '--force', dir, sha]);
  });
}

export function removeClean(cwd: string, dir: string): Promise<void> {
  return queued(cwd, () => forget(cwd, dir));
}

/**
 * Give a branch its own working copy, so an agent can work on it while others
 * work elsewhere. If the copy already exists (an interrupted ticket), it is
 * kept as it is.
 */
export function branchWorkspace(cwd: string, branch: string, dir: string): Promise<void> {
  return queued(cwd, async () => {
    if (fs.existsSync(path.join(dir, '.git'))) {
      const current = (await runProcess('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, timeoutMs: 60_000 })).output.trim();
      if (current === branch) return;
    }
    await forget(cwd, dir);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const exists = (await git(cwd, ['branch', '--list', branch])).trim() !== '';
    await git(cwd, exists ? ['worktree', 'add', '--force', dir, branch] : ['worktree', 'add', '--force', '-b', branch, dir, 'main']);
  });
}

/**
 * Give a branch a working copy that contains the work of other branches that
 * are not merged yet, so a ticket can be drafted on top of the tickets it
 * depends on. Returns false, leaving nothing behind, if those branches do not
 * fit together.
 */
export function branchWorkspaceFrom(cwd: string, branch: string, dir: string, bases: string[]): Promise<boolean> {
  return queued(cwd, async () => {
    await forget(cwd, dir);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const exists = (await git(cwd, ['branch', '--list', branch])).trim() !== '';
    await git(cwd, exists ? ['worktree', 'add', '--force', dir, branch] : ['worktree', 'add', '--force', '-b', branch, dir, bases[0] ?? 'main']);
    for (const base of exists ? bases : bases.slice(1)) {
      const res = await runProcess('git', ['merge', '--no-edit', base], { cwd: dir, timeoutMs: 120_000 });
      if (res.exitCode !== 0) {
        await runProcess('git', ['merge', '--abort'], { cwd: dir, timeoutMs: 60_000 });
        await forget(cwd, dir);
        if (!exists) await git(cwd, ['branch', '-D', branch], true);
        return false;
      }
    }
    return true;
  });
}

/** Bring the main branch's latest state into the branch checked out in `dir`. Returns false, leaving the copy untouched, if the two conflict. */
export async function mergeMainInto(dir: string): Promise<boolean> {
  const res = await runProcess('git', ['merge', '--no-edit', 'main'], { cwd: dir, timeoutMs: 120_000 });
  if (res.exitCode === 0) return true;
  await runProcess('git', ['merge', '--abort'], { cwd: dir, timeoutMs: 60_000 });
  return false;
}

export { pathsOverlap } from '../../shared/paths.ts';

export async function diffStatFromMain(dir: string): Promise<string> {
  return (await git(dir, ['diff', '--stat', 'main...HEAD'])).trim();
}

/** Files that differ between two commits or trees. */
export async function changedBetween(dir: string, from: string, to: string): Promise<string[]> {
  if (!from || !to) return []; // an attempt that ended before its content was recorded has nothing to compare
  return (await git(dir, ['diff', '--name-only', from, to], true)).split('\n').filter((l) => l && !/^(fatal|error|warning):/.test(l));
}

/** Files that exist at `to` and did not exist at `from`. */
export async function addedBetween(dir: string, from: string, to: string): Promise<string[]> {
  return (await git(dir, ['diff', '--name-only', '--diff-filter=A', from, to], true)).split('\n').filter(Boolean);
}

/** Files first added by commits whose message matches, anywhere in the repository's history. */
export async function addedByCommits(cwd: string, messagePattern: string, under: string): Promise<string[]> {
  const out = await git(cwd, ['log', '--all', '--diff-filter=A', '--name-only', '--format=', '-E', `--grep=${messagePattern}`, '--', under], true);
  return [...new Set(out.split('\n').filter(Boolean))];
}

export async function trackedFiles(cwd: string): Promise<string[]> {
  return (await git(cwd, ['ls-files', '-z'])).split('\0').filter(Boolean);
}

/** A rule entry ending in "/" covers a folder; anything else names one file. */
export function matchesPath(file: string, entry: string): boolean {
  const e = entry.replace(/^\.\//, '').replace(/\*+$/, '');
  if (e === '') return false; // an empty entry must never mean "everything"
  return e.endsWith('/') ? file.startsWith(e) : file === e;
}

export interface PathRule {
  /** If set, only paths starting with one of these may change. */
  allow?: string[];
  /** Paths starting with one of these may never change. */
  deny?: string[];
}

/**
 * Undo any change an agent made outside what its task permits.
 * This is a deterministic brake: it does not rely on the agent obeying its prompt.
 * Returns the paths that were reverted.
 */
export async function enforcePathRule(cwd: string, rule: PathRule): Promise<string[]> {
  const raw = await git(cwd, ['status', '--porcelain', '-z', '-uall']);
  const entries = raw.split('\0').filter(Boolean);
  const reverted: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    if (code.includes('R') || code.includes('C')) i++; // next entry is the rename source
    if (file.startsWith(SCRATCH)) continue; // the harness's own working folder is never policed: result files live there
    const denied = rule.deny?.some((p) => matchesPath(file, p)) ?? false;
    const allowed = rule.allow ? rule.allow.some((p) => matchesPath(file, p)) : true;
    if (!denied && allowed) continue;
    if (code === '??') {
      fs.rmSync(path.join(cwd, file), { force: true });
    } else {
      await git(cwd, ['reset', '-q', 'HEAD', '--', file], true);
      const restored = await runProcess('git', ['checkout', '--', file], { cwd, timeoutMs: 60_000 });
      if (restored.exitCode !== 0) fs.rmSync(path.join(cwd, file), { force: true }); // newly added file
    }
    reverted.push(file);
  }
  return reverted;
}
