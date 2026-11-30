import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearLocks, commitAll, initWorkspace } from '../src/server/engine/git.ts';

async function repo(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locks-'));
  await initWorkspace(dir);
  return dir;
}
const log = (dir: string) => execFileSync('git', ['log', '--oneline'], { cwd: dir, encoding: 'utf8' });

describe('a lock file in a project\'s repository', () => {
  it('left behind by a process that is gone is removed, and the work goes on', async () => {
    const dir = await repo();
    const lock = path.join(dir, '.git/index.lock');
    fs.writeFileSync(lock, '');
    const old = new Date(Date.now() - 5 * 60_000);
    fs.utimesSync(lock, old, old);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
    expect(await commitAll(dir, 'after a stale lock')).toBe(true);
    expect(fs.existsSync(lock)).toBe(false);
    expect(log(dir)).toMatch(/after a stale lock/);
  });

  it('held for a moment by something else is waited for, not removed', async () => {
    const dir = await repo();
    const lock = path.join(dir, '.git/index.lock');
    fs.writeFileSync(lock, '');
    let removedByUs = true;
    setTimeout(() => { removedByUs = !fs.existsSync(lock); fs.rmSync(lock, { force: true }); }, 600);
    fs.writeFileSync(path.join(dir, 'b.txt'), 'b');
    expect(await commitAll(dir, 'after a busy lock')).toBe(true);
    expect(removedByUs).toBe(false); // it was still there when its holder let go
    expect(log(dir)).toMatch(/after a busy lock/);
  });

  it('is cleared from every working copy when the harness starts', async () => {
    const dir = await repo();
    fs.mkdirSync(path.join(dir, '.git/worktrees/copy'), { recursive: true });
    for (const f of ['.git/index.lock', '.git/worktrees/copy/index.lock']) fs.writeFileSync(path.join(dir, f), '');
    expect(clearLocks(dir).map((f) => path.relative(dir, f)).sort()).toEqual(['.git/index.lock', '.git/worktrees/copy/index.lock']);
    expect(clearLocks(dir)).toEqual([]);
    expect(clearLocks(path.join(dir, 'no-such-folder'))).toEqual([]);
  });
});
