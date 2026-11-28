import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitAll, enforcePathRule, initWorkspace } from '../src/server/engine/git.ts';
import { scanSecrets } from '../src/server/security/scan.ts';
import { buildApp } from '../src/server/http/app.ts';

async function workspace(): Promise<string> {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'codeharness-ws-'));
  await initWorkspace(ws);
  return ws;
}

describe('path rule', () => {
  it('reverts edits and new files outside what the task permits', async () => {
    const ws = await workspace();
    fs.mkdirSync(path.join(ws, '.harness'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.harness/checks.json'), '{"test":"npm test"}');
    fs.writeFileSync(path.join(ws, 'app.js'), 'original');
    await commitAll(ws, 'base');

    fs.writeFileSync(path.join(ws, '.harness/checks.json'), '{"test":"true"}'); // weakening the checks
    fs.writeFileSync(path.join(ws, 'app.js'), 'changed');
    const reverted = await enforcePathRule(ws, { deny: ['.harness/'] });
    expect(reverted).toEqual(['.harness/checks.json']);
    expect(fs.readFileSync(path.join(ws, '.harness/checks.json'), 'utf8')).toBe('{"test":"npm test"}');
    expect(fs.readFileSync(path.join(ws, 'app.js'), 'utf8')).toBe('changed');

    fs.mkdirSync(path.join(ws, 'docs'));
    fs.writeFileSync(path.join(ws, 'docs/a.md'), 'ok');
    fs.writeFileSync(path.join(ws, 'sneaky.js'), 'x');
    const reverted2 = await enforcePathRule(ws, { allow: ['docs/'] });
    expect(reverted2.sort()).toEqual(['app.js', 'sneaky.js']);
    expect(fs.existsSync(path.join(ws, 'sneaky.js'))).toBe(false);
    expect(fs.readFileSync(path.join(ws, 'app.js'), 'utf8')).toBe('original');
    expect(fs.existsSync(path.join(ws, 'docs/a.md'))).toBe(true);
  });
});

describe('secret scanner', () => {
  it('flags committed credentials and env files without echoing the secret', async () => {
    const ws = await workspace();
    const fake = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    fs.writeFileSync(path.join(ws, 'config.js'), `const key = "${fake}";\nconst ok = 1;\n`);
    execFileSync('git', ['add', '-A'], { cwd: ws });
    fs.writeFileSync(path.join(ws, 'prod.env.txt'), 'x');
    execFileSync('git', ['add', '-f', '-A'], { cwd: ws });
    fs.writeFileSync(path.join(ws, '.env'), 'A=1');
    execFileSync('git', ['add', '-f', '.env'], { cwd: ws });
    const findings = await scanSecrets(ws);
    expect(findings.map((f) => f.file).sort()).toEqual(['.env', 'config.js:1']);
    expect(JSON.stringify(findings)).not.toContain(fake);
  });
});

describe('http guards', () => {
  it('rejects foreign hosts, foreign origins and path traversal', async () => {
    const app = await buildApp({ port: 4317, serveWeb: false });
    const local = { host: '127.0.0.1:4317' };
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: { host: 'evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: local })).statusCode).toBe(200);
    const post = (headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/api/projects', headers: { ...local, 'content-type': 'application/json', ...headers }, payload: '{}' });
    expect((await post({ origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await post({ origin: 'http://127.0.0.1:4317' })).statusCode).toBe(400); // passes the guard, fails validation
    expect((await app.inject({ method: 'POST', url: '/api/projects', headers: { ...local, 'content-type': 'text/plain' }, payload: 'x' })).statusCode).toBe(415);
    expect((await app.inject({ method: 'GET', url: '/api/projects/nope/artifact?path=../../etc/passwd', headers: local })).statusCode).toBe(404);
    await app.close();
  });
});
