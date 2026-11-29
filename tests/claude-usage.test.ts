import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseClaudeUsage, readClaudeUsage } from '../src/server/agents/claudeUsage.ts';
import { scopeOfWindow } from '../src/server/agents/accounts.ts';

const answer = (rate_limits: unknown, over: object = {}) => ({ session: {}, subscription_type: 'max', rate_limits_available: true, rate_limits, behaviors: null, ...over });

describe("Claude Code's usage answer", () => {
  it('reads every window with its reset time, and the plan', () => {
    const { limits } = parseClaudeUsage(answer({ five_hour: { utilization: 42, resets_at: '2030-01-01T10:00:00Z' }, seven_day: { utilization: 81.5, resets_at: '2030-01-05T00:00:00Z' }, seven_day_opus: { utilization: 100, resets_at: '2030-01-05T00:00:00Z' }, seven_day_sonnet: null, model_scoped: [{ display_name: 'Fable', utilization: 12, resets_at: null }, { display_name: 'Opus', utilization: 3, resets_at: null }] }));
    expect(limits).toMatchObject({ limited: false, plan: 'max', window: 'seven_day' });
    expect(limits!.utilization).toBeCloseTo(0.815);
    expect(Object.keys(limits!.windows!)).toEqual(['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_fable']); // a fixed name is not doubled by a per-model row
    expect(limits!.windows!.five_hour).toEqual({ utilization: 0.42, resetsAt: new Date('2030-01-01T10:00:00Z') });
    expect(limits!.windows!.seven_day_fable).toEqual({ utilization: 0.12, resetsAt: undefined });
    expect([scopeOfWindow('seven_day_fable'), scopeOfWindow('seven_day_opus'), scopeOfWindow('seven_day_oauth_apps'), scopeOfWindow('seven_day')]).toEqual(['fable', 'opus', undefined, undefined]);
  });

  it('rests the whole account only for a window that applies to every model, until the last such window resets', () => {
    const modelOnly = parseClaudeUsage(answer({ five_hour: { utilization: 10, resets_at: null }, seven_day_opus: { utilization: 100, resets_at: '2030-01-05T00:00:00Z' } })).limits!;
    expect(modelOnly.limited).toBe(false);
    const both = parseClaudeUsage(answer({ five_hour: { utilization: 100, resets_at: '2030-01-01T10:00:00Z' }, seven_day: { utilization: 104, resets_at: '2030-01-05T00:00:00Z' } })).limits!;
    expect(both.limited).toBe(true);
    expect(both.resetsAt).toEqual(new Date('2030-01-05T00:00:00Z'));
  });

  it('says in words when there are no plan limits or the answer is unreadable', () => {
    expect(parseClaudeUsage(answer(null, { rate_limits_available: false, subscription_type: null })).error).toMatch(/API key/);
    expect(parseClaudeUsage('nonsense').error).toMatch(/does not understand/);
  });

  it('asks the tool the documented way and stops it afterwards', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-claude-'));
    const fake = path.join(dir, 'claude.cjs');
    fs.writeFileSync(fake, `#!/usr/bin/env node
const a = process.argv.slice(2).join(' ');
if (a !== '-p --input-format stream-json --output-format stream-json --verbose') process.exit(2);
console.log(JSON.stringify({ type: 'autocompact_state', value: {} }));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  const good = m.type === 'control_request' && m.request.subtype === 'get_usage' && m.request.skip_behaviors === true;
  console.log(JSON.stringify({ type: 'control_response', response: good ? { subtype: 'success', request_id: m.request_id, response: { subscription_type: 'pro', rate_limits_available: true, rate_limits: { five_hour: { utilization: 7, resets_at: '2030-01-01T10:00:00Z' } } } } : { subtype: 'error', request_id: m.request_id, error: 'bad request' } }));
});
setTimeout(() => {}, 60000);
`, { mode: 0o755 });
    const started = Date.now();
    const out = await readClaudeUsage(fake, process.env);
    expect(out.limits).toMatchObject({ plan: 'pro', limited: false, windows: { five_hour: { utilization: 0.07 } } });
    expect(Date.now() - started).toBeLessThan(10_000); // it did not wait for the tool to end by itself
    expect((await readClaudeUsage(path.join(dir, 'missing'), process.env)).error).toMatch(/could not be started/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
