import fs from 'node:fs';
import path from 'node:path';
import type { AgentAdapter, AgentRunRequest } from './adapter.ts';

// A simulated agent. It needs no AI and no keys: it writes small, fixed
// outputs so the whole pipeline can be exercised in tests and in demo mode.

function write(cwd: string, rel: string, content: string): void {
  const file = path.join(cwd, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

export const mockAdapter: AgentAdapter = {
  id: 'mock',
  async detect() {
    return { id: 'mock', label: 'Simulated agent (demo)', available: true, version: 'built in', hint: 'No AI involved. Used for demo projects and tests.' };
  },
  async run(req: AgentRunRequest) {
    const { cwd, ctx } = req;
    const out = ctx.outputFile ?? '';
    req.onOutput(`[simulated agent] task: ${req.task}\n`);
    await new Promise((r) => setTimeout(r, Number(process.env.CODEHARNESS_MOCK_DELAY_MS ?? 600)));
    switch (req.task) {
      case 'questions':
        write(cwd, out, json({
          questions: [
            { id: 'q1', question: 'Who is the main user of this product?', why: 'It decides which features matter first.', options: ['Just me', 'A small team', 'The public'], recommended: 'Just me' },
            { id: 'q2', question: 'What is the single most important thing it must do?', why: 'The first version is built around this.' },
            { id: 'q3', question: 'Does it store personal or sensitive data?', why: 'It changes the security requirements.', options: ['Yes', 'No', 'Not sure'], recommended: 'No' },
          ],
        }));
        break;
      case 'brief':
        write(cwd, 'docs/brief.md', `# Product brief: ${ctx.projectName}\n\n**Idea.** ${ctx.idea}\n\n## Goal\nA demo greeting tool that proves the pipeline end to end.\n\n## Users\nThe product owner.\n\n## Success\nRunning the tool prints a greeting.\n`);
        write(cwd, 'docs/glossary.md', '# Glossary\n\n**Greeting**: the line of text the tool prints for a given name.\n');
        break;
      case 'spec':
        write(cwd, 'docs/spec.md', `# Specification\n\n## User stories\n1. As a user I can get a greeting for a name.\n2. As a user I can run it from the command line.\n\n## Acceptance criteria\n- \`greet("Ada")\` returns \`Hello, Ada!\`.\n- An empty name is rejected with an error.\n\n## Out of scope\n- Translations.\n`);
        break;
      case 'architecture':
        write(cwd, 'docs/architecture.md', '# Architecture\n\n## Stack\nNode.js with the built-in test runner. No dependencies, so nothing to audit.\n\n## Modules\n| Module | Interface | Responsibility |\n|---|---|---|\n| `greet` | `greet(name): string` | Build the greeting, validate input |\n| `cli` | `main(argv): string` | Read arguments, call `greet` |\n\n## Testing\nUnit tests per module through its public interface.\n');
        write(cwd, 'docs/adr/0001-node-no-dependencies.md', '# ADR 0001: Node.js without dependencies\n\n**Decision.** Use plain Node.js.\n\n**Why.** Smallest attack surface and nothing to install.\n\n**Alternatives.** TypeScript (more safety, more setup).\n');
        write(cwd, 'package.json', json({ name: 'demo', version: '0.0.1', type: 'module', private: true }) + '\n');
        write(cwd, '.harness/checks.json', json({ test: 'node --test' }) + '\n');
        break;
      case 'plan':
        write(cwd, out, json({
          tickets: [
            { id: 'T1', title: 'Greeting function', description: 'Implement greet(name) with input validation.', acceptance: ['greet("Ada") returns "Hello, Ada!"', 'Empty name throws'], dependsOn: [], module: 'greet' },
            { id: 'T2', title: 'Command-line entry', description: 'main(argv) reads a name and returns the greeting.', acceptance: ['main(["Ada"]) returns "Hello, Ada!"'], dependsOn: ['T1'], module: 'cli' },
          ],
        }));
        break;
      case 'implement':
      case 'fix':
        if (ctx.ticket?.id === 'T2') {
          write(cwd, 'src/cli.js', "import { greet } from './greet.js';\n\nexport function main(argv) {\n  return greet(argv[0] ?? '');\n}\n");
          write(cwd, 'test/cli.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { main } from '../src/cli.js';\n\ntest('main greets the first argument', () => {\n  assert.equal(main(['Ada']), 'Hello, Ada!');\n});\n");
        } else {
          write(cwd, 'src/greet.js', "export function greet(name) {\n  if (typeof name !== 'string' || name.trim() === '') {\n    throw new Error('name is required');\n  }\n  return `Hello, ${name.trim()}!`;\n}\n");
          write(cwd, 'test/greet.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/greet.js';\n\ntest('greets by name', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada!');\n});\n\ntest('rejects an empty name', () => {\n  assert.throws(() => greet(' '));\n});\n");
        }
        break;
      case 'review':
        write(cwd, out, json({ verdict: 'approve', summary: 'Matches the ticket and is covered by tests.', findings: [{ severity: 'minor', file: 'src', summary: 'Consider documenting the public function.' }] }));
        break;
      case 'security':
        write(cwd, 'docs/security-report.md', '# Security report\n\nNo secrets found. No third-party dependencies. Input is validated before use.\n\n**Verdict: pass.**\n');
        write(cwd, out, json({ verdict: 'pass', summary: 'No issues found in the demo project.', findings: [] }));
        break;
      case 'security_fix':
        break;
    }
    req.onOutput('[simulated agent] finished\n');
    return { exitCode: 0, timedOut: false };
  },
};
