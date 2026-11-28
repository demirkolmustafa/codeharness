import fs from 'node:fs';
import path from 'node:path';
import { runProcess } from '../agents/process.ts';

async function git(cwd: string, args: string[], allowFail = false): Promise<string> {
  const res = await runProcess('git', args, { cwd, timeoutMs: 120_000 });
  if (res.exitCode !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} failed:\n${res.output.slice(-2000)}`);
  return res.output;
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
  const ignore = path.join(cwd, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '.harness/tmp/\nnode_modules/\n.env\n.env.*\n');
  await commitAll(cwd, 'chore: initialise project');
}

/** Stage everything and commit. Returns false when there was nothing to commit. */
export async function commitAll(cwd: string, message: string): Promise<boolean> {
  await git(cwd, ['add', '-A']);
  const status = await git(cwd, ['status', '--porcelain']);
  if (status.trim() === '') return false;
  await git(cwd, ['commit', '-m', message]);
  return true;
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

/**
 * Check a commit out into an empty folder: exactly the committed files and
 * nothing else. Whatever the agent left lying around in the workspace
 * (installed packages, untracked files, caches) is not there.
 */
export async function checkoutClean(cwd: string, sha: string, dir: string): Promise<void> {
  await removeClean(cwd, dir);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(cwd, ['worktree', 'add', '--detach', '--force', dir, sha]);
}

export async function removeClean(cwd: string, dir: string): Promise<void> {
  await git(cwd, ['worktree', 'remove', '--force', dir], true);
  fs.rmSync(dir, { recursive: true, force: true });
  await git(cwd, ['worktree', 'prune'], true);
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
