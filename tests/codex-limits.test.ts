import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCodexLimits, readCodexLimits, useCodexReset } from '../src/server/agents/codexLimits.ts';

describe("Codex's usage limits", () => {
  it('reads both windows, the plan and the reset credits from the answer the tool documents', () => {
    const l = parseCodexLimits({ rateLimits: { planType: 'pro', primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: null }, rateLimitReachedType: null }, rateLimitResetCredits: { availableCount: 2 } })!;
    expect(l.limited).toBe(false);
    expect(l.window).toBe('five_hour');
    expect(l.utilization).toBeCloseTo(0.42);
    expect(l.windows!.five_hour!.resetsAt!.getTime()).toBe(1900000000 * 1000);
    expect(l.windows!.seven_day).toEqual({ utilization: 0.07, resetsAt: undefined });
    expect(l).toMatchObject({ plan: 'pro', resetCredits: 2 });
  });

  it('treats a full window or a reported stop as a limit, and names unusual windows by their length', () => {
    const full = parseCodexLimits({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: null } })!;
    expect(full.limited).toBe(true);
    expect(full.resetsAt!.getTime()).toBe(1900000000 * 1000);
    expect(parseCodexLimits({ rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300 }, rateLimitReachedType: 'workspace_owner_credits_depleted' } })!.limited).toBe(true);
    expect(Object.keys(parseCodexLimits({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: 1440 }, secondary: { usedPercent: 2 } } })!.windows!)).toEqual(['1_day', 'secondary']);
    expect(parseCodexLimits({})).toBeUndefined();
    expect(parseCodexLimits({ rateLimits: {} })!.windows).toEqual({});
  });

  it('talks to the tool in the documented order and explains an account without a plan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-codex-'));
    const fake = (answer: string) => {
      const file = path.join(dir, `codex-${Math.random().toString(36).slice(2)}.cjs`);
      fs.writeFileSync(file, `#!/usr/bin/env node
if (process.argv[2] !== 'app-server') process.exit(2);
let seen = [];
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l); seen.push(m.method);
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: { userAgent: 'x' } }));
  if (m.method === 'account/rateLimits/read') { console.log('{"method":"configWarning","params":{}}'); console.log(JSON.stringify(seen.join(',') === 'initialize,initialized,account/rateLimits/read' ? Object.assign({ id: m.id }, ${answer}) : { id: m.id, error: { message: 'wrong order ' + seen } })); }
});
`, { mode: 0o755 });
      return file;
    };
    const ok = await readCodexLimits(fake(`{ result: { rateLimits: { primary: { usedPercent: 5, windowDurationMins: 300 } } } }`), process.env);
    expect(ok.limits?.windows).toEqual({ five_hour: { utilization: 0.05, resetsAt: undefined } });
    const none = await readCodexLimits(fake(`{ error: { code: -32600, message: 'codex account authentication required to read rate limits' } }`), process.env);
    expect(none).toEqual({ error: 'This Codex account is not signed in with a ChatGPT plan, so it has no usage window and no limit resets.' });
    expect((await readCodexLimits(path.join(dir, 'missing'), process.env)).error).toMatch(/could not be started/);

    // Using a reset: the documented request, with the key that makes a repeat count once.
    const reset = path.join(dir, 'codex-reset.cjs');
    fs.writeFileSync(reset, `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
  if (m.method === 'account/rateLimitResetCredit/consume') console.log(JSON.stringify(m.params.idempotencyKey === 'k1' && Object.keys(m.params).length === 1 ? { id: m.id, result: { outcome: process.env.OUTCOME } } : { id: m.id, error: { message: 'bad params' } }));
});
`, { mode: 0o755 });
    expect(await useCodexReset(reset, { ...process.env, OUTCOME: 'reset' }, 'k1')).toEqual({ outcome: 'reset' });
    expect(await useCodexReset(reset, { ...process.env, OUTCOME: 'noCredit' }, 'k1')).toEqual({ outcome: 'noCredit' });
    expect((await useCodexReset(reset, { ...process.env, OUTCOME: 'surprise' }, 'k1')).error).toMatch(/Check in the Codex app/);
    expect((await useCodexReset(reset, process.env, 'other')).error).toBe('Codex could not use a reset: bad params');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
