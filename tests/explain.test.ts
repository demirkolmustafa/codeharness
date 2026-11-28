import { describe, expect, it } from 'vitest';
import { explainFailure } from '../src/server/agents/explain.ts';

const CODEX = `or \`gpt-6.2-astra\` not found. Defaulting to fallback metadata; this can degrade performance and cause issues. ERROR: {"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The 'gpt-6.2-astra' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found","subreason":"model_not_in_accessible_catalog"}}`;

describe('explaining tool failures', () => {
  it('names the unavailable model and says where it is set', () => {
    const fromDefault = explainFailure('codex', CODEX, '')!;
    expect(fromDefault).toContain('"gpt-6.2-astra"');
    expect(fromDefault).toContain("tool's own default");
    expect(fromDefault).toContain('~/.codex/config.toml');
    expect(explainFailure('codex', CODEX, 'gpt-6.2-astra')).toContain('Change or clear the Model field');
  });
  it('recognises a signed-out account and leaves unknown errors alone', () => {
    expect(explainFailure('claude', 'Error: Not logged in. Please run /login', '')).toContain('not signed in');
    expect(explainFailure('codex', 'TypeError: x is not a function', '')).toBeUndefined();
  });
});
