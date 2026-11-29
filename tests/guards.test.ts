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

describe('reading results out of test output', () => {
  it('matches examples to pass and fail lines from different test runners, and never guesses', async () => {
    const { parseExampleResults, failureSignature } = await import('../src/server/engine/checks.ts');
    const out = [
      '✔ E1 greeting a named person (0.6ms)',
      'not ok 2 - E2 rejecting an empty name',
      'PASS  acceptance/cli.test.js > E3 greeting from the command line',
      'tests/test_api.py::test_E4_upgrade PASSED',
      '✖ E5 duplicate webhook is ignored (1.2ms)',
      'E12 is mentioned here without any result',
      '✔ E10 something else',
    ].join('\n');
    const r = parseExampleResults(out, ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E12']);
    expect(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.state]))).toEqual({ E1: 'passed', E2: 'failed', E3: 'passed', E4: 'passed', E5: 'failed', E6: 'not_seen', E12: 'not_seen' });
    expect(r.E1!.line).toContain('E1 greeting');

    // the same failure with different timings and counts has the same fingerprint; a different failure does not
    expect(failureSignature(['test', 'expected 1 to equal 2 (3.21ms) at line 14'])).toBe(failureSignature(['test', 'expected 9 to equal 7 (0.5ms) at line 99']));
    expect(failureSignature(['test', 'expected 1 to equal 2'])).not.toBe(failureSignature(['test', 'cannot find module greet']));
  });
});

describe('saying what failed', () => {
  it('finds the lines that name the failure, not the closing line of totals', async () => {
    const { failureLines } = await import('../src/server/engine/checks.ts');
    const playwright = ['Running 5 tests using 1 worker', '  \u001b[32m\u2713\u001b[39m  1 [chromium] \u203a acceptance/feed-reading.spec.ts:12:1 \u203a E7 reads a post (1.2s)', '  \u2718  2 [chromium] \u203a acceptance/feed-reading.spec.ts:30:1 \u203a E8 marks a sponsored post (30.1s)', '', '  1) [chromium] \u203a acceptance/feed-reading.spec.ts:30:1 \u203a E8 marks a sponsored post', '    Test timeout of 30000ms exceeded.', '    Error: locator.click: Test timeout of 30000ms exceeded.', '', '  1 failed', '    [chromium] \u203a acceptance/feed-reading.spec.ts:30:1 \u203a E8 marks a sponsored post', '  4 passed (2.4m)'].join('\n');
    const lines = failureLines(playwright);
    expect(lines[0]).toBe('\u2718 2 [chromium] \u203a acceptance/feed-reading.spec.ts:30:1 \u203a E8 marks a sponsored post (30.1s)');
    expect(lines).toContain('1 failed');
    expect(lines).toContain('Test timeout of 30000ms exceeded.');
    expect(lines.join(' ')).not.toContain('4 passed');
    expect(failureLines('all good\n4 passed')).toEqual([]);
    expect(failureLines(Array.from({ length: 30 }, (_, i) => `Error: number ${i}`).join('\n'))).toHaveLength(8);
  });
});
