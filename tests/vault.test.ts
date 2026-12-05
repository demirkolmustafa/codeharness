import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject, secretsFile, workDir } from '../src/server/core/store.ts';
import { isKeyName, keyLeaks, keyNames, keysFile, keyStatuses, removeKey, scrubber, setKey } from '../src/server/core/vault.ts';
import { commitAll } from '../src/server/engine/git.ts';
import { createProject, whenSettled } from '../src/server/engine/orchestrator.ts';
import { buildApp } from '../src/server/http/app.ts';

const reload = (id: string) => loadProject(id) as Project;
async function quietProject(): Promise<Project> {
  const created = await createProject({ name: 'Keys', idea: 'A tool that greets people.', autonomy: 'every_stage', demo: true });
  await whenSettled(created.id);
  return reload(created.id);
}
const KEY = 'sk-live-Zx81ThisIsTheSecretValue9Qp4';

describe('a project\'s keys for the outside services its product uses', () => {
  it('accepts only names that cannot change how programs on this computer behave', () => {
    for (const ok of ['MAPS_API_KEY', 'GREETING_API_KEY', 'STRIPE_SECRET', 'OPENAI_API_KEY', 'DB2_URL']) expect(isKeyName(ok), ok).toBe(true);
    for (const bad of ['PATH', 'HOME', 'PORT', 'NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'GIT_SSH_COMMAND', 'NPM_CONFIG_REGISTRY', 'PYTHONPATH', 'BASH_ENV', 'CODEHARNESS_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'lower_case', 'A', '1ST_KEY', 'HAS SPACE', 'SEMI;COLON', '']) expect(isKeyName(bad), bad).toBe(false);
  });

  it('keeps a key in a file only the owner\'s account can read, and tells the page no more than that it is there', async () => {
    const p = await quietProject();
    expect(keyStatuses(p.id, ['GREETING_API_KEY'])).toEqual([{ name: 'GREETING_API_KEY', set: false, ending: undefined, at: undefined }]);
    expect(() => setKey(p.id, 'PATH', KEY)).toThrow(/capital letters/);
    expect(() => setKey(p.id, 'GREETING_API_KEY', 'short')).toThrow(/at least 8 characters/);
    expect(() => setKey(p.id, 'GREETING_API_KEY', `two\nlines of ${KEY}`)).toThrow(/one line/);
    expect(() => setKey(p.id, 'GREETING_API_KEY', 'x'.repeat(4001))).toThrow(/too long/);
    expect(keyNames(p.id)).toEqual([]);

    setKey(p.id, 'GREETING_API_KEY', `  ${KEY}\n`); // pasted with a space before and a line end after
    setKey(p.id, 'SHORT_ONE', 'abcd1234');
    expect(fs.statSync(secretsFile(p.id)).mode & 0o777).toBe(0o600);
    const told = keyStatuses(p.id, ['GREETING_API_KEY', 'NOT_STORED']);
    expect(told.map((k) => [k.name, k.set, k.ending])).toEqual([['GREETING_API_KEY', true, 'Qp4'.padStart(4, '9')], ['NOT_STORED', false, undefined], ['SHORT_ONE', true, undefined]]); // a short key shows no ending: four characters would be half of it
    expect(JSON.stringify(told)).not.toContain(KEY);
    // The project's own record, which the page and the agents' instructions are made from, never holds it.
    expect(fs.readFileSync(path.join(path.dirname(secretsFile(p.id)), 'project.json'), 'utf8')).not.toContain(KEY);

    removeKey(p.id, 'SHORT_ONE');
    expect(keyNames(p.id)).toEqual(['GREETING_API_KEY']);
  });

  it('hands the product a file a shell loads to exactly the stored value, whatever characters the key contains', async () => {
    const p = await quietProject();
    const awkward = `it's "$HOME" \`whoami\` $(id) \\n ; rm -rf ~ # é`;
    setKey(p.id, 'AWKWARD_KEY', awkward);
    setKey(p.id, 'PLAIN_KEY', KEY);
    const file = path.join(workDir(p.id, 'key-file-test'), 'real.env');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, keysFile(p.id), { mode: 0o600 });
    const read = (name: string) => execFileSync('sh', ['-c', `set -a; . "$1"; set +a; printf %s "$${name}"`, 'sh', file], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    expect(read('AWKWARD_KEY')).toBe(awkward);
    expect(read('PLAIN_KEY')).toBe(KEY);
    expect(keysFile(p.id, ['PLAIN_KEY'])).toBe(`export PLAIN_KEY='${KEY}'\n`);
  });

  it('takes a key out of text, also when it arrives cut in two', async () => {
    const p = await quietProject();
    setKey(p.id, 'GREETING_API_KEY', KEY);
    setKey(p.id, 'LONGER_KEY', `${KEY}-and-more`); // one key that begins like another
    const scrub = scrubber(p.id);
    expect(scrub.text(`key=${KEY}.`)).toBe('key=<key GREETING_API_KEY>.');
    expect(scrub.text(`both ${KEY}-and-more and ${KEY}`)).toBe('both <key LONGER_KEY> and <key GREETING_API_KEY>');
    // Output arrives in pieces of any size.
    for (const size of [1, 2, 5, 7, 13, 64]) {
      const s = scrubber(p.id);
      const whole = `Starting with ${KEY} as the key.\nAgain: ${KEY}-and-more\nDone.\n`;
      let out = '';
      for (let i = 0; i < whole.length; i += size) out += s.feed(whole.slice(i, i + size));
      out += s.end();
      expect(out, `pieces of ${size}`).toBe('Starting with <key GREETING_API_KEY> as the key.\nAgain: <key LONGER_KEY>\nDone.\n');
    }
    // Two keys that overlap where they meet: no part of either is left standing.
    const q = await quietProject();
    setKey(q.id, 'FIRST_KEY', 'aaaa-1111-shared');
    setKey(q.id, 'SECOND_KEY', 'shared-2222-bbbb');
    for (const size of [1, 3, 11, 200]) {
      const s = scrubber(q.id);
      const whole = 'x aaaa-1111-shared-2222-bbbb y aaaa-1111-shared z shared-2222-bbbb.';
      let out = '';
      for (let i = 0; i < whole.length; i += size) out += s.feed(whole.slice(i, i + size));
      out += s.end();
      expect(out, `pieces of ${size}`).toBe('x <key FIRST_KEY><key SECOND_KEY> y <key FIRST_KEY> z <key SECOND_KEY>.');
    }
    // With nothing stored, text passes through untouched and nothing is held back.
    const empty = scrubber((await quietProject()).id);
    expect(empty.feed('abc')).toBe('abc');
    expect(empty.end()).toBe('');
  });

  it('takes a key out of any file before it is saved into the project\'s history, and tells the owner', async () => {
    const p = await quietProject();
    setKey(p.id, 'GREETING_API_KEY', KEY);
    const ws = p.workspace;
    fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'src/config.js'), `export const key = "${KEY}";\n`);
    fs.writeFileSync(path.join(ws, '.env'), `GREETING_API_KEY=${KEY}\n`);
    fs.writeFileSync(path.join(ws, 'README.md'), 'Nothing secret here.\n');
    expect(await commitAll(ws, 'chore: a careless commit')).toBe(true);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: ws, encoding: 'utf8' });
    expect(git('show', 'HEAD:src/config.js')).toBe('export const key = "KEY_REMOVED_BY_THE_HARNESS_GREETING_API_KEY";\n');
    expect(git('log', '--all', '-p')).not.toContain(KEY);
    expect(fs.readFileSync(path.join(ws, 'src/config.js'), 'utf8')).not.toContain(KEY);
    expect(fs.readFileSync(path.join(ws, 'README.md'), 'utf8')).toBe('Nothing secret here.\n');
    // A file that is not text keeps every other byte it holds.
    const bytes = Buffer.concat([Buffer.from([0x00, 0xff, 0xfe, 0x80]), Buffer.from(KEY), Buffer.from([0xc3, 0x28, 0x00])]);
    fs.writeFileSync(path.join(ws, 'data.bin'), bytes);
    await commitAll(ws, 'chore: a data file');
    expect(fs.readFileSync(path.join(ws, 'data.bin'))).toEqual(Buffer.concat([Buffer.from([0x00, 0xff, 0xfe, 0x80]), Buffer.from('KEY_REMOVED_BY_THE_HARNESS_GREETING_API_KEY'), Buffer.from([0xc3, 0x28, 0x00])]));
    const leaks = keyLeaks(p.id);
    expect(leaks.map((l) => [l.name, l.file]).sort()).toEqual(expect.arrayContaining([['GREETING_API_KEY', 'src/config.js']]));
    expect(JSON.stringify(leaks)).not.toContain(KEY);
    // The same in a copy of the project that an agent works in.
    const copy = workDir(p.id, 'leak-copy');
    fs.mkdirSync(copy, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: copy });
    execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: copy });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: copy });
    fs.writeFileSync(path.join(copy, 'notes.txt'), `the key is ${KEY}\n`);
    await commitAll(copy, 'chore: in a copy');
    expect(execFileSync('git', ['log', '-p'], { cwd: copy, encoding: 'utf8' })).not.toContain(KEY);
    expect(keyLeaks(p.id).some((l) => l.file === 'notes.txt')).toBe(true);
  });
});

describe('the page and the keys', () => {
  it('can store a key and take one away, and is never handed one back', async () => {
    const p = await quietProject();
    const app = await buildApp({ port: 4317, serveWeb: false });
    const headers = { host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'content-type': 'application/json' };
    const call = async (method: 'GET' | 'PUT' | 'POST', url: string, body?: unknown) => {
      const res = await app.inject({ method, url, headers: method === 'GET' ? { host: headers.host } : headers, payload: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.statusCode, text: res.body, json: JSON.parse(res.body) as { keys?: { name: string; set: boolean; ending?: string }[]; leaks?: unknown[]; error?: string } };
    };
    const stored = await call('PUT', `/api/projects/${p.id}/keys/GREETING_API_KEY`, { value: KEY });
    expect(stored.status).toBe(200);
    expect(stored.json.keys).toEqual([expect.objectContaining({ name: 'GREETING_API_KEY', set: true, ending: KEY.slice(-4) })]);
    expect(stored.text).not.toContain(KEY);
    // Nothing the page can ask for contains it.
    for (const url of [`/api/projects/${p.id}/keys`, `/api/projects/${p.id}`, '/api/projects', '/api/meta']) expect((await call('GET', url)).text, url).not.toContain(KEY);
    // The project remembers the key's name, so the owner sees it in the list.
    expect(reload(p.id).real!.keys).toEqual([{ name: 'GREETING_API_KEY', what: 'A key you added yourself.', how: '' }]);

    const bad = await call('PUT', `/api/projects/${p.id}/keys/NODE_OPTIONS`, { value: '--require /tmp/x.js' });
    expect(bad.status).toBe(409);
    expect(bad.json.error).toMatch(/must not be a name the computer itself uses/);
    expect((await call('PUT', `/api/projects/${p.id}/keys/GREETING_API_KEY`, { value: 'abc' })).json.error).toMatch(/at least 8 characters/);
    expect(keyNames(p.id)).toEqual(['GREETING_API_KEY']);
    // A page of another site cannot store or remove a key.
    expect((await app.inject({ method: 'PUT', url: `/api/projects/${p.id}/keys/OTHER_KEY`, headers: { ...headers, origin: 'https://evil.example' }, payload: JSON.stringify({ value: KEY }) })).statusCode).toBe(403);

    const removed = await call('POST', `/api/projects/${p.id}/keys/GREETING_API_KEY/remove`, {});
    expect(removed.json.keys).toEqual([expect.objectContaining({ name: 'GREETING_API_KEY', set: false })]);
    expect(keyNames(p.id)).toEqual([]);
    await app.close();
  });
});
