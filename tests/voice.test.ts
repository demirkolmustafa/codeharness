import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../src/server/agents/registry.ts';
import { buildPrompt } from '../src/server/engine/playbook.ts';

const vars = { projectName: 'X', idea: 'Y', outputFile: 'out.json', round: '1', answers: '' };

describe('agent voice', () => {
  it('defaults to ultracave for working commentary', () => {
    expect(defaultSettings().agentVoice).toBe('ultracave');
    const prompt = buildPrompt('analyst', 'questions', vars, 'ultracave');
    expect(prompt).toContain('maximum compression');
    expect(prompt).toContain('Never cut: negations');
  });

  it('always tells agents to write what the owner reads in plain language, and puts that rule last', () => {
    for (const voice of ['normal', 'caveman', 'ultracave'] as const) {
      for (const [role, task] of [['analyst', 'questions'], ['analyst', 'brief'], ['backend', 'implement'], ['reviewer', 'review'], ['pentester', 'pentest']] as const) {
        const prompt = buildPrompt(role, task, vars, voice);
        const plain = prompt.indexOf('always plain language');
        expect(plain, `${voice}/${task}`).toBeGreaterThan(-1);
        expect(prompt).toContain('every question, its reason, its options');
        expect(plain).toBeGreaterThan(prompt.indexOf('How you talk while you work')); // -1 when voice is normal
      }
    }
  });

  it('adds no compression rules in normal voice', () => {
    expect(buildPrompt('analyst', 'brief', vars, 'normal')).not.toContain('How you talk while you work');
  });

  it('lets only agent-to-agent working papers be compressed', () => {
    expect(buildPrompt('tester', 'spec_risk', vars, 'ultracave')).toContain('working paper');
    expect(buildPrompt('analyst', 'spec', vars, 'ultracave')).not.toContain('working paper');
    expect(buildPrompt('analyst', 'questions', vars, 'ultracave')).not.toContain('working paper');
    expect(buildPrompt('tester', 'spec_risk', vars, 'normal')).not.toContain('working paper');
  });
});
