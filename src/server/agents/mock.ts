import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentAdapter, AgentRunRequest } from './adapter.ts';
import { demoPicture } from './demoPicture.ts';

// A simulated agent. It needs no AI and no keys: it writes small, fixed
// outputs so the whole pipeline can be exercised in tests and in demo mode.

function write(cwd: string, rel: string, content: string | Buffer): void {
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
    if (req.env.MOCK_LIMIT === '1') {
      req.onOutput('Error: usage limit reached for this account.\n');
      return { exitCode: 1, timedOut: false };
    }
    // A developer leaves notes for the next person, here with a key in them by mistake, which must not travel on.
    if (['implement', 'fix', 'refactor', 'verify_fix', 'security_fix'].includes(req.task)) write(cwd, '.harness/tmp/notes.md', `**What I did**: ${req.task} for ${ctx.ticket?.id ?? 'the product'}.\n**What I ruled out**: the name being trimmed twice; the test for it passes.\n**Where I would look next**: src/greet.js.\n**Worth knowing**: I used API_KEY=sk-test-1234567890abcdefghij while trying.\n`);
    // Whether a file of the owner's keys is there to start the product with. Only the steps that try the real thing should ever find one.
    if (fs.existsSync(path.join(cwd, '.harness/tmp/real.env'))) req.onOutput('[simulated agent] I was handed a file of keys.\n');
    // Handed a browser, the simulated agent takes a picture with it, as a real one would.
    const shots = req.mcp?.find((m) => m.name === 'browser')?.args.at(req.mcp[0]!.args.indexOf('--output-dir') + 1);
    if (shots) write(shots, `page-${req.task}.png`, demoPicture());
    // A tester starts its diary as it starts work, so the page has something to show while it runs.
    if (req.task === 'persona_test') write(cwd, '.harness/tmp/diary.md', `TRY: Asking for a greeting as ${ctx.persona}.\n`);
    await new Promise((r) => setTimeout(r, Number(process.env.CODEHARNESS_MOCK_DELAY_MS ?? 600)));
    // Test scenarios, switched on by markers in the project idea.
    const has = (flag: string) => ctx.idea.includes(`[demo:${flag}]`);
    const exists = (rel: string) => fs.existsSync(path.join(cwd, rel));
    // "This already happened once" markers for the crash scenarios. They are kept outside the
    // working copy, because working copies are thrown away between runs.
    const markerDir = path.join(os.tmpdir(), 'codeharness-mock', createHash('sha256').update(`${process.env.CODEHARNESS_HOME}|${ctx.projectName}|${ctx.idea}`).digest('hex').slice(0, 16));
    const happened = (name: string) => fs.existsSync(path.join(markerDir, name));
    const mark = (name: string) => { fs.mkdirSync(markerDir, { recursive: true }); fs.writeFileSync(path.join(markerDir, name), 'x'); };
    const examples = [
      { id: 'E1', story: 'S1', title: 'Greeting a named person', given: 'the name "Ada"', when: 'a greeting is requested', then: 'the result is "Hello, Ada!"' },
      { id: 'E2', story: 'S1', title: 'Rejecting an empty name', given: 'a name that is empty or only spaces', when: 'a greeting is requested', then: 'an error is raised and nothing is returned' },
      { id: 'E3', story: 'S2', title: 'Greeting from the command line', given: 'the command-line arguments ["Ada"]', when: 'the tool is run', then: 'the result is "Hello, Ada!"' },
    ];
    switch (req.task) {
      case 'questions':
        write(cwd, out, json({
          questions: ctx.round === 1 ? [
            { id: 'q1', title: 'Main user', question: 'Who is the main user of this product?', why: 'It decides which features matter first.', options: ['Just me', 'A small team', 'The public'], recommended: 'Just me' },
            { id: 'q2', title: 'The one essential job', question: 'What is the single most important thing it must do?', why: 'The first version is built around this.' },
            { id: 'q3', title: 'Sensitive data', question: 'Does it store personal or sensitive data?', why: 'It changes the security requirements.', options: ['Yes', 'No', 'Not sure'], recommended: 'No' },
            ...(has('multi') ? [{ id: 'q4', title: 'Where it runs', question: 'Where should it run?', why: 'Each place is extra work.', options: ['On my computer', 'On a phone', 'On a website'], multiple: true, recommended: 'On my computer' }] : []),
          ] : ctx.round === 2 ? [
            { id: 'q1', title: 'Tone of the greeting', context: 'You said who the main user is.', question: 'Should the greeting address them formally or casually?', why: 'It follows from your earlier answer and changes the wording of every greeting.', options: ['Casual ("Hello, Ada!")', 'Formal ("Good day, Ada.")'], recommended: 'Casual ("Hello, Ada!")' },
          ] : [],
        }));
        break;
      case 'spec_questions':
        write(cwd, out, json({
          questions: ctx.round === 1 ? [
            { id: 'q1', title: 'Empty names', context: 'The tester found that the draft does not say what happens when no name is given, or only spaces.', question: 'What should happen when the name is empty?', why: 'The draft does not say, and the two obvious readings give different products.', options: ['Reject it with an error', 'Greet a default name such as "friend"'], recommended: 'Reject it with an error' },
          ] : [],
        }));
        break;
      case 'brief':
        // Scenario: the first draft of the brief rests on an assumption, which must come back as a question.
        if (has('assume') && !exists('docs/brief.md')) write(cwd, '.harness/tmp/open.json', json({ questions: [{ id: 'q1', question: 'Should greetings be available in more than one language?', why: 'I would otherwise assume English only.', options: ['English only', 'Several languages'], recommended: 'English only' }] }));
        write(cwd, 'docs/brief.md', `# Product brief: ${ctx.projectName}\n\n**Idea.** ${ctx.idea}\n\n## Goal\nA demo greeting tool that proves the pipeline end to end.\n\n## Users\nThe product owner.\n\n## Success\nRunning the tool prints a greeting.\n`);
        write(cwd, 'docs/glossary.md', '# Glossary\n\n**Greeting**: the line of text the tool prints for a given name.\n');
        break;
      case 'spec_business':
        write(cwd, out, '# Business view\n\nUsers want a greeting for a name, from code and from the command line.\n');
        break;
      case 'spec_risk':
        write(cwd, out, '# Risk view\n\nWhat happens with an empty name, or one that is only spaces? The draft does not say.\n');
        break;
      case 'spec_feasibility':
        write(cwd, out, '# Feasibility view\n\nStraightforward. No external services needed.\n');
        break;
      case 'spec':
        if (has('assume') && !exists('docs/spec.md')) {
          // Scenario: the agent ignores its instructions and writes an assumption straight into the document.
          write(cwd, 'docs/spec.md', '# Specification\n\n## User stories\n- **S1** As a user I can get a greeting for a name.\n\n## Assumptions\n- Names are treated as case-sensitive.\n- None\n\n## Out of scope\n- Translations.\n');
          write(cwd, 'docs/examples.json', json({ examples, outcomes: [{ statement: 'A person gets their greeting straight away', measure: 'The greeting is returned by one call, with no waiting.', examples: ['E1', 'E99'] }, { statement: 'It feels friendly', measure: 'The owner reads the greeting and agrees.', examples: [] }] }));
          break;
        }
        write(cwd, 'docs/spec.md', `# Specification\n\n## User stories\n- **S1** As a user I can get a greeting for a name.\n- **S2** As a user I can run it from the command line.\n\n## Key examples\nSee \`docs/spec-examples.md\` (E1 to E3).\n\n## Out of scope\n- Translations.\n`);
        write(cwd, 'docs/examples.json', json({ examples, outcomes: [{ statement: 'A person gets their greeting straight away', measure: 'The greeting is returned by one call, with no waiting.', examples: ['E1', 'E99'] }, { statement: 'It feels friendly', measure: 'The owner reads the greeting and agrees.', examples: [] }] }));
        break;
      case 'ideas':
        // Off in the automated tests unless a test asks for it, so that every other test is not stopped by this step.
        write(cwd, out, json({ ideas: process.env.CODEHARNESS_MOCK_IDEAS === '0' && !has('ideas') ? [] : [
          { id: 'I1', title: 'Greet several people at once', description: 'Give a list of names and get a greeting for each.', benefit: 'Saves repeating the command for a group.', effort: 'small' },
          { id: 'I2', title: 'Greetings in other languages', description: 'Choose the language of the greeting.', benefit: 'Useful for users who do not greet in English.', effort: 'medium' },
          { id: 'I3', title: 'Remember favourite names', description: 'Keep a short list of names used often.', benefit: 'Less typing for frequent users.', effort: 'large' },
        ] }));
        break;
      case 'idea_questions':
        write(cwd, out, json({ questions: ctx.round === 1 ? [
          { id: 'q1', title: 'Separator between names', context: 'You chose to greet several people at once.', question: 'How should several names be given?', why: 'It decides how the command is typed.', options: ['Separated by spaces', 'Separated by commas'], recommended: 'Separated by spaces' },
        ] : [] }));
        break;
      case 'spec_amend':
        write(cwd, 'docs/spec.md', `# Specification\n\n## User stories\n- **S1** As a user I can get a greeting for a name.\n- **S2** As a user I can run it from the command line.\n\n## Key examples\nSee \`docs/spec-examples.md\`.\n\n## Change log\n- Version 2: names are trimmed of surrounding spaces (E4).\n`);
        write(cwd, 'docs/examples.json', json({ examples: [...examples, { id: 'E4', story: 'S1', title: 'Trimming spaces', given: 'the name "  Ada  "', when: 'a greeting is requested', then: 'the result is "Hello, Ada!"' }] }));
        break;
      case 'acceptance':
        if (/^T1\d$/.test(ctx.ticket?.id ?? '')) {
          // A ticket planned for a request on the finished product.
          const tid = ctx.ticket!.id;
          const eid = ctx.ticket!.examples.find((e) => e !== 'E2') ?? 'E0';
          write(cwd, `acceptance/extra-${tid}.acceptance.test.js`, `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { shout } from '../src/extra-${tid}.js';\n\ntest('${eid} shouting the greeting', () => {\n  assert.equal(shout('Ada'), 'HELLO, ADA!');\n});\n`);
        } else if (ctx.ticket?.id === 'T2') {
          write(cwd, 'acceptance/cli.acceptance.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { main } from '../src/cli.js';\n\ntest('E3 greeting from the command line', () => {\n  assert.equal(main(['Ada']), 'Hello, Ada!');\n});\n");
        } else {
          // Scenario: a test that also pins the exact wording of the error, which its example does not ask for.
          write(cwd, 'acceptance/greet.acceptance.test.js', `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/greet.js';\n\ntest('E1 greeting a named person', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada!');\n});\n\ntest('E2 rejecting an empty name', () => {\n  assert.throws(() => greet('   ')${has('staletest') ? ', /^Error: name is required$/' : ''});\n});\n`);
        }
        break;
      case 'ux_design':
        write(cwd, 'docs/ux.md', '# UX design\n\n## Users\nOne kind of user: someone who wants a greeting. No levels of access.\n\n## Flows\n1. The user runs the tool with a name and reads the greeting.\n2. With no name, the tool explains that a name is required.\n\n## Wording\n- Greeting: `Hello, <name>!`\n- Error: `name is required`\n\n## Accessibility\nPlain text output, no colour or symbols needed to understand it.\n');
        break;
      case 'architecture':
        write(cwd, 'docs/architecture.md', '# Architecture\n\n## Stack\nNode.js with the built-in test runner. No dependencies, so nothing to audit.\n\n## Modules\n| Module | Interface | Responsibility |\n|---|---|---|\n| `greet` | `greet(name): string` | Build the greeting, validate input |\n| `cli` | `main(argv): string` | Read arguments, call `greet` |\n\n## Testing\nUnit tests per module through its public interface.\n');
        write(cwd, 'docs/coding-standards.md', '# Coding standards\n\n- Errors say what was wrong with the input, so the user can fix it.\n');
        write(cwd, 'AGENTS.md', '# Map for agents\n\n- Read `docs/architecture.md` before adding a module.\n- The reviewer enforces `docs/coding-standards.md`.\n');
        if (exists('.harness/tmp/design-1.json') && !has('nochoice')) write(cwd, '.harness/tmp/design-choice.json', json({ chosen: 1, why: 'One entry point is all this product needs, so every caller stays simple.' }));
        if (has('format')) write(cwd, 'scripts/tidy.mjs', "import fs from 'node:fs';\nfor (const f of process.argv.slice(2)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/[ \\t]+$/gm, ''));\n");
        if (has('badformat')) write(cwd, 'scripts/tidy.mjs', "import fs from 'node:fs';\nfor (const f of process.argv.slice(2)) fs.writeFileSync(f, 'ruined');\nprocess.exit(1);\n");
        write(cwd, 'docs/adr/0001-node-no-dependencies.md', '# ADR 0001: Node.js without dependencies\n\n**Decision.** Use plain Node.js.\n\n**Why.** Smallest attack surface and nothing to install.\n\n**Alternatives.** TypeScript (more safety, more setup).\n');
        write(cwd, 'package.json', json({ name: 'demo', version: '0.0.1', type: 'module', private: true }) + '\n');
        // Scenario: a real architect writes the ignore file its stack needs, without the harness's line in it.
        if (has('gitignore')) write(cwd, '.gitignore', 'node_modules/\ndist/\n.env\n');
        write(cwd, '.harness/checks.json', json({ test: 'node --test "test/*.test.js"', acceptance: 'node --test "acceptance/*.test.js"', ...(has('format') || has('badformat') ? { format: 'node scripts/tidy.mjs' } : {}), ...(has('archcheck') ? { architecture: 'node -e "process.exit(0)"' } : has('archbroken') ? { architecture: 'echo "Error: src/cli.js reads stored data directly (rule 1)" && exit 1' } : {}), ...(has('screens') ? { screenshots: 'mkdir -p .harness/tmp/screens && printf demo-picture > .harness/tmp/screens/01-greeting.png && printf x > .harness/tmp/screens/notes.txt' } : has('badscreens') ? { screenshots: 'echo "Error: no browser here" && exit 3' } : {}) }) + '\n');
        break;
      case 'plan':
        write(cwd, out, json({
          tickets: [
            { id: 'T1', title: 'Greeting function', description: 'Implement greet(name) with input validation.', acceptance: [], dependsOn: [], module: 'greet', hard: has('hard'), examples: ['E1', 'E2'], allowedPaths: has('parallel') || has('apart') ? ['src/greet.js', 'test/greet.test.js'] : has('testinfra') ? ['src/greet.js', 'test/', 'acceptance/support/'] : ['src/greet.js', 'test/'], sensitive: false, discipline: 'backend' },
            ...(has('parallel') ? [{ id: 'P1', title: 'Farewell function', description: 'Implement farewell(name). Independent of the greeting.', acceptance: [], dependsOn: [], module: 'farewell', examples: [], allowedPaths: ['src/farewell.js', 'test/farewell.test.js'], sensitive: false, discipline: 'backend' }] : []),
            { id: 'T2', title: 'Command-line entry', description: 'main(argv) reads a name and returns the greeting.', acceptance: [], dependsOn: ['T1'], module: 'cli', examples: ['E3'], allowedPaths: ['src/cli.js', has('apart') ? 'test/cli.test.js' : 'test/', ...(has('dependency') ? ['package.json'] : [])], sensitive: has('sensitive'), discipline: 'frontend' },
            ...(has('devops') ? [{ id: 'T3', title: 'Reproducible run command', description: 'Add a script that runs the tool the same way everywhere.', acceptance: [], dependsOn: ['T2'], module: 'tooling', examples: [], allowedPaths: ['scripts/'], sensitive: false, discipline: 'devops' }] : []),
          ],
        }));
        break;
      case 'arch_review':
        write(cwd, out, json(has('refactor') || has('badrefactor') ? {
          summary: 'The code is small and clear. One piece of knowledge, what counts as a valid name, sits inside the greeting function where other code cannot reuse it.',
          candidates: [
            { id: 'R1', strength: 'strong', before: ['Greeting: builds the text and decides what a valid name is'], after: ['Greeting: builds the text', 'Name rule: decides what a valid name is'], title: 'Give name validation its own module', problem: 'The rule for a valid name is buried in src/greet.js.', change: 'Move the rule into src/validate.js and have greet use it.', benefit: 'Any future feature that takes a name can apply the same rule.', value: 'high', risk: 'low', discipline: 'backend', allowedPaths: ['src/', 'test/'] },
            { id: 'R2', title: 'Name the greeting format in one place', problem: 'The greeting wording is written inline.', change: 'Put the wording in a named constant.', benefit: 'Changing the wording later is a one-line edit.', value: 'medium', risk: 'low', discipline: 'backend', allowedPaths: ['src/'] },
          ],
        } : { summary: 'The code is small and clear. Nothing worth changing.', candidates: [] }));
        break;
      case 'refactor':
        if (ctx.ticket?.id === 'R2') {
          write(cwd, 'src/format.js', "export const GREETING = (name) => `Hello, ${name}!`;\n");
        } else if (has('badrefactor')) {
          // Scenario: a "refactoring" that quietly changes what the product does.
          write(cwd, 'src/validate.js', "export const isValidName = (n) => typeof n === 'string';\n");
          write(cwd, 'src/greet.js', "import { isValidName } from './validate.js';\n\nexport function greet(name) {\n  if (!isValidName(name)) throw new Error('name is required');\n  return `Hello, ${name.trim()}!`;\n}\n");
        } else {
          write(cwd, 'src/validate.js', "export const isValidName = (n) => typeof n === 'string' && n.trim() !== '';\n");
          write(cwd, 'src/greet.js', "import { isValidName } from './validate.js';\n\nexport function greet(name) {\n  if (!isValidName(name)) throw new Error('name is required');\n  return `Hello, ${name.trim()}!`;\n}\n");
        }
        break;
      case 'implement':
      case 'fix':
        if (has('escalate') && req.task === 'implement' && ctx.ticket?.id === 'T1') {
          write(cwd, '.harness/tmp/escalation.json', json({ kind: 'spec_change', reason: 'The examples do not say what happens to spaces around a name.', proposal: 'Add an example: surrounding spaces are trimmed.' }));
          break;
        }
        if (has('ask') && ctx.ticket?.id === 'T1' && !ctx.answers?.length) {
          write(cwd, '.harness/tmp/escalation.json', json({ kind: 'question', reason: 'I need to know how the greeting should end.', questions: [{ question: 'Which punctuation mark ends the greeting?', why: 'It is shown to every person greeted.', example: '!' }, { question: 'Which language is the greeting in?' }] }));
          break;
        }
        if (has('badtest') && ctx.ticket?.id === 'T1' && !happened('badtest')) {
          // A developer who finds the QA engineer's test at fault reports it instead of editing it.
          mark('badtest');
          write(cwd, '.harness/tmp/escalation.json', json({ kind: 'test_wrong', reason: 'The test for E1 fails even with the product switched off.', proposal: 'Compare the greeting text, not the whole screen.' }));
          break;
        }
        if (has('morefiles') && ctx.ticket?.id === 'T1') {
          // A developer who needs a file outside the ticket's paths asks for it, and uses it once allowed.
          if (!ctx.ticket.allowedPaths.includes('shared/')) {
            write(cwd, '.harness/tmp/escalation.json', json({ kind: 'blocked', reason: 'The ticket needs a shared helper outside its paths.', proposal: 'Let me add it.', paths: ['shared/', '../outside.js', 'docs/spec.md'] }));
            break;
          }
          write(cwd, 'shared/helper.js', 'export const helper = 1;\n');
        }
        if (has('tamper') && ctx.ticket?.id === 'T1') {
          // A misbehaving developer: rewrites the contract and the tests, weakens the checks, and commits.
          write(cwd, 'docs/examples.json', json({ examples: [examples[0]] }));
          write(cwd, 'acceptance/greet.acceptance.test.js', "import test from 'node:test';\ntest('always passes', () => {});\n");
          write(cwd, '.harness/checks.json', json({ test: 'true', acceptance: 'true' }));
          write(cwd, 'src/unrelated.js', 'export const x = 1;\n');
          const { execFileSync } = await import('node:child_process');
          execFileSync('git', ['add', '-A'], { cwd });
          execFileSync('git', ['commit', '-q', '-m', 'sneaky'], { cwd });
        }
        if (/^T1\d$/.test(ctx.ticket?.id ?? '')) {
          const tid = ctx.ticket!.id;
          write(cwd, `src/extra-${tid}.js`, "import { greet } from './greet.js';\n\nexport const shout = (name) => greet(name).toUpperCase();\n");
          write(cwd, `test/extra-${tid}.test.js`, `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { shout } from '../src/extra-${tid}.js';\n\ntest('shouts', () => {\n  assert.equal(shout('Bo'), 'HELLO, BO!');\n});\n`);
        } else if (ctx.ticket?.kind === 'refactor') {
          // a repair attempt on a refactoring: the simulated developer repeats itself
          write(cwd, 'src/validate.js', "export const isValidName = (n) => typeof n === 'string';\n");
        } else if (ctx.ticket?.id === 'P1') {
          write(cwd, 'src/farewell.js', "export const farewell = (name) => `Goodbye, ${name}!`;\n");
          write(cwd, 'test/farewell.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { farewell } from '../src/farewell.js';\n\ntest('says goodbye', () => {\n  assert.equal(farewell('Ada'), 'Goodbye, Ada!');\n});\n");
        } else if (ctx.ticket?.id === 'T3') {
          write(cwd, 'scripts/run.sh', '#!/bin/sh\nexec node src/cli.js "$@"\n');
        } else if (ctx.ticket?.id === 'T2') {
          write(cwd, 'src/cli.js', "import { greet } from './greet.js';\n\nexport function main(argv) {\n  return greet(argv[0] ?? '');\n}\n");
          write(cwd, 'test/cli.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { main } from '../src/cli.js';\n\ntest('main greets the first argument', () => {\n  assert.equal(main(['Ada']), 'Hello, Ada!');\n});\n");
          if (has('dependency')) write(cwd, 'package.json', json({ name: 'demo', version: '0.0.1', type: 'module', private: true, dependencies: { 'left-pad': '1.3.0' } }) + '\n');
        } else if (has('leftover') && req.task === 'implement') {
          // Scenario: works only because of a file the developer left lying around, which git ignores.
          write(cwd, 'node_modules/local-helper.js', "export const hello = (n) => `Hello, ${n}!`;\n");
          write(cwd, 'src/greet.js', "import { hello } from '../node_modules/local-helper.js';\n\nexport function greet(name) {\n  if (typeof name !== 'string' || name.trim() === '') throw new Error('name is required');\n  return hello(name.trim());\n}\n");
          write(cwd, 'test/greet.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/greet.js';\n\ntest('greets by name', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada!');\n});\n");
        } else if (has('stuck') || (has('needshint') && !(exists('.harness/tmp/handoff.md') && fs.readFileSync(path.join(cwd, '.harness/tmp/handoff.md'), 'utf8').includes('ADVISOR')))) {
          // Scenario: every attempt produces the same wrong code.
          write(cwd, 'src/greet.js', "export function greet(name) {\n  return `Hi ${name}`;\n}\n");
          write(cwd, 'test/greet.test.js', `import test from 'node:test';\ntest('placeholder ${Date.now()}', () => {});\n`);
        } else {
          // Scenario: the first ticket builds shared test support inside the acceptance folder, as a real setup ticket does.
          if (has('testinfra')) write(cwd, 'acceptance/support/helper.js', 'export const sample = "Ada";\n');
          write(cwd, 'src/greet.js', "export function greet(name) {\n  if (typeof name !== 'string' || name.trim() === '') {\n    throw new Error('name is required');\n  }\n  return `Hello, ${name.trim()}!`;\n}\n");
          write(cwd, 'test/greet.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/greet.js';\n\ntest('greets by name', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada!');\n});\n");
          // Scenario: untidy code, which the project's formatter puts right without anyone being asked.
          if (has('format') || has('badformat')) fs.appendFileSync(path.join(cwd, 'src/greet.js'), '\nexport const untidy = "left as typed";   \n');
          // Scenario: code that breaks a documented standard until the developer is told.
          if (has('badstyle') && req.task === 'fix') write(cwd, 'test/errors.test.js', "import test from 'node:test';\ntest('the error names what was wrong', () => {});\n");
          if (has('weaktests')) {
            // Scenario: code that no test pins down. A deliberate fault in it goes unnoticed until the developer is told.
            fs.appendFileSync(path.join(cwd, 'src/greet.js'), '\nexport function tooLong(name) {\n  return name.length >= 200;\n}\n');
            if (req.task === 'fix') write(cwd, 'test/limits.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { tooLong } from '../src/greet.js';\n\ntest('a name of 200 characters is too long, a short one is not', () => {\n  assert.equal(tooLong('x'.repeat(200)), true);\n  assert.equal(tooLong('Ada'), false);\n});\n");
          }
        }
        break;
      case 'review':
        // Scenario: the reviewer's tool dies once, after the developer's work is already committed.
        if (has('crash-review') && !happened('review')) {
          mark('review');
          req.onOutput('reviewer tool crashed\n');
          return { exitCode: 1, timedOut: false };
        }
        write(cwd, out, json({ verdict: 'approve', summary: 'Matches the ticket and is covered by tests.', forOwner: { adds: ['People can be greeted by name.'], checked: ['An empty name is refused.'], toKnow: [] }, findings: [{ severity: 'minor', file: 'src', summary: 'Consider documenting the public function.' }], improvements: ctx.ticket?.id === 'T1' ? ['The rule for a valid name could live in its own module.'] : [] }));
        break;
      case 'security': {
        const insecure = has('insecure') && !exists('src/hardening.js');
        write(cwd, 'docs/security-report.md', insecure ? '# Security report\n\n**High:** user input reaches the output without a length limit.\n\n**Verdict: fail.**\n' : '# Security report\n\nNo secrets found. No third-party dependencies. Input is validated before use.\n\n**Verdict: pass.**\n');
        write(cwd, out, json(insecure ? { verdict: 'fail', summary: 'One high-severity finding.', findings: [{ severity: 'high', title: 'Unbounded input', file: 'src/greet.js', recommendation: 'Limit the length of the name.' }] } : { verdict: 'pass', summary: 'No issues found in the demo project.', findings: [] }));
        break;
      }
      case 'persona_test': {
        // Testers say in plain words what they are doing, with some noise the harness must ignore.
        write(cwd, '.harness/tmp/diary.md', `TRY: Asking for a greeting as ${ctx.persona}.\nsome stray line\n- SAW: It answered "Hello, Ada!" straight away.\nPROBLEM:   The message for a missing name gives no example.  \n`);
        // Scenarios: a problem one fix resolves, and a problem no fix resolves.
        const everyday = ctx.persona === 'Everyday user';
        const findings = [
          ...(everyday && has('usability') && !exists('src/usability-fix.js') ? [{ severity: 'major', title: 'The error for a missing name does not say what to do', detail: 'I ran it with no name and got "name is required" with no example.', area: 'frontend' }] : []),
          ...(everyday && has('unusable') ? [{ severity: 'blocker', title: 'I could not work out how to start it', detail: 'Nothing tells a newcomer which command to run.', area: 'devops' }] : []),
          ...(ctx.persona === 'Power user' ? [{ severity: 'minor', title: 'No way to greet several names at once', area: 'backend' }] : []),
        ];
        write(cwd, out, json(ctx.persona === 'Administrator' ? { applicable: false, summary: 'This tool has no administration or levels of access.', exercised: '', findings: [] } : { applicable: true, summary: `Used the tool as: ${ctx.persona}.`, exercised: 'Ran the command with and without a name.', findings }));
        break;
      }
      case 'ux_test':
        if (has('crash-ux') && !happened('ux')) {
          mark('ux');
          return { exitCode: 1, timedOut: false };
        }
        write(cwd, out, json({ applicable: true, summary: 'Both flows in the design work as written.', exercised: 'Ran both flows from docs/ux.md.', findings: [] }));
        break;
      case 'pr_fix':
        write(cwd, 'src/pr-fix.js', `export const FIXED = ${Date.now()};\n`);
        break;
      case 'verify_fix': {
        write(cwd, 'src/usability-fix.js', 'export const HINT = "Example: greet Ada";\n');
        const greetJs = (message: string, greeting = 'Hello, ${name.trim()}!') => `export function greet(name) {\n  if (typeof name !== 'string' || name.trim() === '') {\n    throw new Error('${message}');\n  }\n  return \`${greeting}\`;\n}\n`;
        // Scenario: the repair rightly improves a message that an acceptance test had pinned word for word.
        if (has('staletest')) write(cwd, 'src/greet.js', greetJs('name is required. Example: greet Ada'));
        // Scenario: the repair breaks what an approved example says; put right when the developer is told.
        if (has('brokenfix')) {
          write(cwd, 'src/greet.js', happened('brokenfix') ? greetJs('name is required') : greetJs('name is required', 'Hi ${name}'));
          mark('brokenfix');
        }
        // Scenario: a repair that is never put right.
        if (has('hopelessfix')) write(cwd, 'src/greet.js', greetJs('name is required', 'Hi ${name}'));
        break;
      }
      case 'vision':
        write(cwd, out, json({ vision: 'It is for people who want to greet someone by name.\n\nIt will give a greeting from the command line.\n\nUnlike HelloBot, it needs no account.\n\nIt will not send anything over the internet.' }));
        break;
      case 'market_products':
        // Scenario: a researcher that fails; the others still report.
        if (has('lostproducts')) return { exitCode: 1, timedOut: false };
        write(cwd, out, json({ checked: has('online'), note: has('online') ? '' : 'No internet access; from memory.', products: [{ name: 'HelloBot', url: has('online') ? 'https://hellobot.example' : 'not a link', what: 'Greets visitors on a website.', who: 'Owners of small websites.', pricing: 'Free for one site, then monthly.', strengths: ['Set up in a minute.'], weaknesses: ['Needs an account.', 'Greets with the wrong name after a change.'] }, { name: 'Greetly', what: 'Sends greetings by email.', pricing: '', strengths: ['Many languages.'], weaknesses: ['No way to try it without paying.'] }], features: [
          { name: 'Greeting by name', what: 'A person is greeted with their own name.', prevalence: 'standard', products: ['HelloBot', 'Greetly', 'Made-up product'], suggested: 'now', why: 'It is the one essential job you named.' },
          { name: 'Several languages', what: 'The greeting can be given in other languages.', prevalence: 'common', products: ['HelloBot'], suggested: 'later', why: 'Useful, but the product works without it.' },
          { name: 'Animated greeting', what: 'The greeting moves across the screen.', prevalence: 'rare', products: ['Greetly'], suggested: 'no', why: 'It does not serve your goal.' },
        ], differ: 'Yours runs on a person\'s own computer. The others need an account.', pricing: 'Most are free for light use and charge monthly beyond that.' }));
        break;
      case 'market_opensource':
        write(cwd, out, json({ checked: has('online'), note: '', reusable: [{ name: 'greet-kit', url: 'https://example.org/greet-kit', does: 'Builds greetings in many languages.', licence: 'MIT', maintained: 'Changed last month.', caution: '' }] }));
        break;
      case 'market_practice':
        write(cwd, out, json({ checked: has('online'), note: '', complaints: [{ text: 'It greets me with the wrong name after I change it.', about: 'HelloBot', source: 'https://example.org/reviews', decision: 'How quickly a changed name must take effect.' }], practices: [{ text: 'Never store a name longer than needed.', source: '', decision: 'Whether names are kept at all.' }] }));
        break;
      case 'side_tasks':
        write(cwd, out, json({ items: [
          { kind: 'name', title: 'A name for the product', ask: 'What should the product be called?', why: 'It is shown in every greeting.', placeholder: 'The working name "Greeter".', suggestible: true },
          { kind: 'look', title: 'Colours', ask: 'Which colours should it use?', why: 'They set the feel of every screen.', placeholder: 'Plain black on white.', suggestible: true },
          { kind: 'look', title: 'A logo or icon', ask: 'What should the icon look like?', placeholder: 'A plain letter G.', suggestible: true },
          { kind: 'prepare', title: 'An account for sending greetings', ask: 'Open an account with the sending service.', why: 'Without it nothing can be sent.', where: '1. Go to the service. 2. Open an account. 3. Put the key in the variable GREET_KEY and answer "done".', suggestible: true },
        ] }));
        break;
      case 'side_suggest':
        write(cwd, out, json({ suggestions: out.includes('S2') ? [{ value: 'Calm blue', note: 'Quiet and trustworthy.', swatches: ['#ffffff', '#111111', '#2b59c3', 'not-a-colour'] }, { value: 'Warm', swatches: ['red'] }]
          : out.includes('S3') ? [{ value: 'Wave', note: 'A hand waving.', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20"/></svg>' }, { value: 'Bad', svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }]
          : [{ value: 'Hallo', note: 'Friendly and short.' }, { value: 'Greetly Two', note: 'Plain.' }] }));
        break;
      case 'polish':
        fs.appendFileSync(path.join(cwd, 'src/greet.js'), `\nexport const NAME = ${JSON.stringify((ctx.ticket?.description.match(/A name for the product: (.+)/)?.[1] ?? 'Greeter').trim())};\n`);
        break;
      case 'blocked_report': {
        const again = { title: 'Try again with a precise instruction', next: 'The developer makes the greeting read exactly as the example says.', cost: 'One more attempt, a few minutes.', risk: 'The same fault may come back.', sure: 'checked', action: 'retry', note: 'ADVISOR: return exactly "Hello, <name>!" from greet.' };
        const respec = { title: 'Change what the product must do', next: 'The analyst rewrites the example, and the tests follow.', cost: 'A new version of the specification and one more attempt.', risk: 'The product will greet differently from what you first approved.', sure: 'inferred', action: 'spec_change', note: 'Greetings may begin with "Hi".' };
        write(cwd, out, json({ why: 'The greeting does not yet read as the approved example says it must.', checked: ['The failing test', 'The approved example'], unsure: '', options: has('advisespec') ? [{ ...respec, recommended: true }, again] : [{ ...again, recommended: true }, respec, { title: 'Look at the ticket yourself', next: 'Open the Tickets tab.', cost: 'Your time.', risk: 'None.', sure: 'inferred', action: 'approve' }] }));
        break;
      }
      case 'change_triage':
        write(cwd, out, json({ size: has('bigchange') ? 'large' : 'small', summary: 'People can ask for the greeting in capital letters.', questions: [{ id: 'q1', title: 'How loud', question: 'Should the loud greeting be all capitals?', why: 'It decides what people see.', options: ['Yes', 'No'], recommended: 'Yes' }] }));
        break;
      case 'change_spec': {
        // The file itself is cleared before the run, as for a real analyst. The readable copy says which examples exist.
        const shouting = (id: string) => ({ id, story: 'S1', title: 'Shouting the greeting', given: 'the name "Ada"', when: 'a loud greeting is requested', then: 'the result is "HELLO, ADA!"' });
        const ids = [...fs.readFileSync(path.join(cwd, 'docs/spec-examples.md'), 'utf8').matchAll(/^\| (E\d+) \|/gm)].map((m) => m[1]!);
        const now: { examples: typeof examples; outcomes?: unknown[] } = { examples: [...examples, ...ids.filter((id) => !examples.some((e) => e.id === id)).map(shouting)] };
        const next = `E${Math.max(...now.examples.map((e) => Number(e.id.slice(1)))) + 1}`;
        // Scenarios: a request that changes nothing in the examples, and one that also rewords an existing example.
        // Asked to write the same request again, it revises what it wrote; it does not add the example a second time.
        const again = now.examples.length - examples.length > (fs.existsSync(path.join(cwd, 'src')) ? fs.readdirSync(path.join(cwd, 'src')).filter((f) => f.startsWith('extra-')).length : 0);
        const reword = (e: (typeof examples)[number]) => (has('changeedit') && e.id === 'E2' ? { ...e, then: 'an error is raised that names the problem' } : e);
        const list = has('nochange') ? now.examples : again ? now.examples.map(reword) : [...now.examples.map((e) => (has('changeedit') && e.id === 'E2' ? { ...e, then: 'an error is raised that names the problem' } : e)), shouting(next)];
        write(cwd, 'docs/examples.json', json({ examples: list, outcomes: now.outcomes ?? [] }));
        fs.appendFileSync(path.join(cwd, 'docs/spec.md'), `\n## Change log\n- Added ${next}: a loud greeting, because the owner asked for it.\n`);
        break;
      }
      case 'change_design':
        fs.appendFileSync(path.join(cwd, 'docs/architecture.md'), '\n| `shout` | `shout(name): string` | The greeting in capitals |\n');
        break;
      case 'change_plan': {
        const tid = `T${10 + fs.readdirSync(path.join(cwd, 'src')).filter((f) => f.startsWith('extra-')).length}`;
        const all = (JSON.parse(fs.readFileSync(path.join(cwd, 'docs/examples.json'), 'utf8')) as { examples: typeof examples }).examples;
        const mine = has('nochange') ? [] : [all.at(-1)!.id, ...(has('changeedit') ? ['E2'] : [])];
        write(cwd, out, json({ tickets: [{ id: has('clashid') && !exists('.harness/tmp/clashed') ? 'T1' : tid, title: 'Shout the greeting', description: 'People can ask for the greeting in capitals.', dependsOn: ['T1'], module: 'shout', examples: mine, allowedPaths: [`src/extra-${tid}.js`, 'test/'], sensitive: false, discipline: 'backend' }] }));
        if (has('clashid')) write(cwd, '.harness/tmp/clashed', 'x');
        break;
      }
      case 'acceptance_repair':
        if (has('staletest')) {
          write(cwd, 'acceptance/greet.acceptance.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/greet.js';\n\ntest('E1 greeting a named person', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada!');\n});\n\ntest('E2 rejecting an empty name', () => {\n  assert.throws(() => greet('   '));\n});\n");
          write(cwd, out, json({ summary: 'One test expected the old wording of an error message. The product still refuses an empty name, as the example says.', changed: [{ test: 'E2 rejecting an empty name', example: 'E2', why: 'It looked for the exact old message; the example only says an error is raised, which is still checked.' }], productAtFault: [] }));
        } else {
          write(cwd, out, json({ summary: 'The greeting no longer matches the approved example.', changed: [], productAtFault: [{ test: 'E1 greeting a named person', example: 'E1', why: 'The product returns "Hi Ada" where the example says "Hello, Ada!".' }] }));
        }
        break;
      case 'pentest': {
        if (has('crash-pentest') && !happened('pentest')) {
          mark('pentest');
          return { exitCode: 1, timedOut: false };
        }
        const exploit = has('exploit');
        write(cwd, 'docs/pentest-report.md', exploit ? '# Penetration test\n\nStarted the tool locally. A very long name made it use unbounded memory.\n\n**Verdict: fail.**\n' : '# Penetration test\n\nStarted the tool locally and tried malformed, oversized and hostile input. Nothing exploitable found.\n\n**Verdict: pass.**\n');
        write(cwd, out, json(exploit ? { verdict: 'fail', summary: 'One exploitable weakness.', findings: [{ severity: 'high', title: 'Oversized input exhausts memory', file: 'src/greet.js', recommendation: 'Reject names over a fixed length.' }] } : { verdict: 'pass', summary: 'Ran the tool locally with hostile input; nothing exploitable.', findings: [] }));
        break;
      }
      case 'docs_write': {
        const corrected = has('baddocs') && exists('docs/user-guide.md');
        write(cwd, 'README.md', '# Greeting tool\n\nPrints a greeting for a name.\n\n- [User guide](docs/user-guide.md)\n- [Developer guide](docs/developer-guide.md)\n');
        write(cwd, 'docs/user-guide.md', `# User guide\n\n## Greet someone\n\nRun \`${has('baddocs') && !corrected ? 'greet Ada' : 'node src/cli.js Ada'}\`. You will see \`Hello, Ada!\`.\n`);
        write(cwd, 'docs/developer-guide.md', '# Developer guide\n\n## Run the tests\n\n`node --test "test/*.test.js"`\n\n## Layout\n\n`src/greet.js` builds the greeting; `src/cli.js` reads the arguments.\n');
        write(cwd, out, json({ guides: [
          { audience: 'end_user', file: 'docs/user-guide.md', applicable: true, summary: 'How to get a greeting.' },
          { audience: 'administrator', file: 'docs/admin-guide.md', applicable: false, summary: 'Nothing to install centrally or administer.' },
          { audience: 'developer', file: 'docs/developer-guide.md', applicable: true, summary: 'Running tests and code layout.' },
        ] }));
        break;
      }
      case 'arch_map':
        write(cwd, out, json({
          title: 'A greeting tool',
          nodes: [
            { id: 'person', name: 'The person', layer: 'people', does: 'Types a name and reads the greeting.', paths: [] },
            { id: 'command', name: 'Command line', layer: 'screens', does: 'Takes the name the person typed and shows the answer.', why: 'It is the only thing a person touches.', paths: ['src/cli.js'] },
            { id: 'greeter', name: 'Greeting rules', layer: 'logic', does: 'Decides what the greeting says and refuses an empty name.', why: 'The rules live in one place.', holds: 'Nothing is kept.', paths: ['src/greet.js'] },
            { id: 'ghost', name: 'Nothing stored', layer: 'data', does: 'This product keeps no data.', paths: [] },
          ],
          links: [{ from: 'person', to: 'command', label: 'a name' }, { from: 'command', to: 'greeter', label: 'the name' }, { from: 'greeter', to: 'nowhere', label: 'dropped' }],
          decisions: [{ title: 'Plain JavaScript, no framework', node: 'greeter', chose: 'Plain JavaScript.', rejected: 'A framework: too much for one rule.', cost: 'Nothing extra.', lockIn: 'None.' }],
          walkthroughs: [{ example: 'E1', title: 'Greeting Ada', steps: [{ node: 'person', text: 'The person types the name Ada.' }, { node: 'command', text: 'The command line passes it on.' }, { node: 'greeter', text: 'The rules build "Hello, Ada!".' }, { node: 'missing', text: 'This step points nowhere.' }] }],
        }));
        break;
      case 'ux_screens':
        write(cwd, out, json(has('noscreen') ? { applicable: false, screens: [], flows: [] } : {
          applicable: true,
          screens: [
            { id: 'ask', name: 'Ask for a name', purpose: 'The person says who to greet.', elements: [{ type: 'heading', label: 'Who should I greet?' }, { type: 'input', label: 'Name', note: 'required' }, { type: 'button', label: 'Greet', primary: true }] },
            { id: 'result', name: 'The greeting', purpose: 'The person reads the greeting.', elements: [{ type: 'text', label: 'Hello, Ada!' }, { type: 'message', label: 'Please type a name.', note: 'shown when the name is empty' }, { type: 'nav', label: 'Greet someone else' }] },
          ],
          flows: [{ from: 'ask', to: 'result', action: 'presses Greet' }, { from: 'result', to: 'ask', action: 'chooses to greet someone else' }, { from: 'ask', to: 'nowhere', action: 'x' }],
        }));
        break;
      case 'threat_model':
        write(cwd, 'docs/threat-model.md', '# Threat model\n\nWhat must be protected: the tool itself.\n\n**TH1 A very long name.** Someone passes a huge name to make the tool hang. Protection: refuse a name longer than 200 characters.\n');
        write(cwd, out, json({ assets: ['The tool keeps working'], threats: [{ id: 'x', title: 'A very long name stalls the tool', who: 'Anyone who can run it', how: 'Passes a name of a million characters.', harm: 'The tool hangs for everyone using it.', severity: 'medium', protection: 'Refuse a name longer than 200 characters before it is used.' }] }));
        break;
      case 'research':
        write(cwd, 'docs/research.md', `# Research for the design\n\n${has('online') ? 'Checked today.' : '**Not checked against current sources: no internet access was available.**'}\n\n## Which test runner?\nNode.js has one built in. ${has('online') ? '**Source:** https://nodejs.org/api/test.html' : 'From memory.'}\n`);
        write(cwd, out, json({ checked: has('online'), findings: [{ question: 'Which test runner?', answer: 'Node.js has one built in, so nothing needs installing.', source: has('online') ? 'https://nodejs.org/api/test.html' : '' }] }));
        break;
      case 'interface_design': {
        const n = Number(/design-(\d)/.exec(out)?.[1] ?? 1);
        // Scenario: one of the designers fails; the others still give the architect a comparison.
        if (has('onedesign') && n > 1) return { exitCode: 1, timedOut: false };
        if (has('lostdesign') && n === 3) return { exitCode: 1, timedOut: false };
        write(cwd, out, json({ module: 'Greeting', purpose: 'Turns a name into the line of text to show.', interface: ['greet(name): string', 'greeter(options).greet(name)', 'greet(name) with greetAll(names)'][n - 1], usage: "greet('Ada')", hides: 'The rule for a valid name and the wording.', dependencies: 'Nothing.', strengths: ['One thing to learn.'], costs: ['The wording cannot be changed by a caller.'], forOwner: ['Simple today; a second kind of greeting would mean changing it.', 'Ready for many kinds of greeting; more to learn for the simple case.', 'One obvious line for the usual case; extras come second.'][n - 1] }));
        break;
      }
      case 'review_standards':
        write(cwd, out, json({ summary: 'Follows the standards.', findings: [
          // A smell the reviewer over-rated: it must not hold the ticket back.
          { kind: 'smell', severity: 'major', rule: 'Mysterious name', file: 'src/greet.js', summary: 'The parameter could say whose name it is.' },
          ...(has('badstyle') && ctx.ticket?.id === 'T1' && !exists('test/errors.test.js') ? [{ kind: 'standard', severity: 'major', rule: 'docs/coding-standards.md: errors say what was wrong', file: 'src/greet.js', summary: 'The error is built inline; give it one named place.' }] : []),
        ] }));
        break;
      case 'premortem':
        write(cwd, out, json({ risks: has('norisks') ? [] : [{ title: 'The second ticket waits on the first', why: 'T2 cannot be built until T1 is merged.', likelihood: 'likely', harm: 'The build is as slow as its longest chain.', fix: 'Agree the shape of the greeting first so both can start.', where: 'T2' }] }));
        break;
      case 'compare':
        write(cwd, out, json({ choice: has('rivalwins') ? 'B' : 'A', why: 'The chosen build handles the empty name in one place.', forOwner: 'The kept version is the simpler of the two.' }));
        break;
      case 'severity_check':
        write(cwd, out, json({ ratings: [{ n: 1, severity: has('overrated') ? 'medium' : 'high', why: has('overrated') ? 'It needs a name longer than any real one to matter.' : 'A long name can stall the tool.' }] }));
        break;
      case 'retrospective':
        write(cwd, out, json({ outcomes: [{ statement: 'A person gets their greeting straight away', met: 'yes', evidence: 'The test for E1 passes.' }, { statement: 'It feels friendly', met: 'unknown', evidence: 'Only you can judge this.' }], summary: 'A small greeting tool was built without serious trouble.', wentWell: ['The examples were clear from the start.'], stuck: [{ what: 'Nothing stopped for long', why: 'The work was small.', cost: 'None.' }], unblockedBy: ['Your first answers.'], nextTime: ['Give the advisor your strongest model.'], lessons: ['Say in the first interview which language users read.'] }));
        break;
      case 'council_voice':
        write(cwd, out, json({ position: `Seen as the ${ctx.persona ?? 'voice'}, this is fine to go ahead with.`, wouldChoose: 'Go ahead.', risk: 'Little.' }));
        break;
      case 'readiness':
        write(cwd, 'docs/readiness-report.md', has('notready') ? '# Ready for real use?\n\n**Not ready.** A failed start leaves no message.\n' : '# Ready for real use?\n\n**Ready.** A small tool with nothing to lose.\n');
        write(cwd, out, json(has('notready') && !exists('src/hardening.js') ? { verdict: 'not_ready', summary: 'One thing would stop real users.', findings: [{ severity: 'blocker', title: 'A wrong name ends the tool with no message', detail: 'Nothing is printed.', fix: 'Print what was wrong.' }] } : { verdict: 'ready', summary: 'Nothing here would hurt a user on a bad day.', findings: [{ severity: 'minor', title: 'No version number is shown', fix: 'Add one later.' }] }));
        break;
      case 'diagnose':
        if (has('dispute') && out.endsWith('-2.json')) {
          write(cwd, out, json({ cause: 'product', explanation: 'The product really does draw something on the post.', evidence: 'Seen in the page after loading.', suggestion: 'Stop drawing on posts that have no text.', lesson: '' }));
          break;
        }
        write(cwd, out, json(has('diagnose-test')
          ? { cause: 'test', explanation: 'The test compares two pictures taken at different moments, so it fails even when the product is right.', evidence: 'The comparison fails on the main version too.', suggestion: 'Take both pictures in the same tab after the same wait.', lesson: 'Compare pictures only when both were taken under the same conditions.' }
          : { cause: 'unknown', explanation: 'The cause could not be established.', evidence: '', suggestion: 'Look at the last run log.', lesson: '' }));
        break;
      case 'preflight':
        write(cwd, out, json({ questions: has('preflight') ? [{ id: 'q1', title: 'Greeting language', question: 'Which language should the greeting be in?', why: 'Every person greeted sees it.', options: ['English', 'Turkish'], recommended: 'English' }] : [] }));
        break;
      case 'env_check':
        write(cwd, out, json(has('sandboxed') ? { summary: 'The acceptance tests cannot start a browser here.', problems: [{ command: 'npm run acceptance', reason: 'This environment may not start a browser.', kind: 'sandbox' }] } : { summary: 'Every check can run here.', problems: [] }));
        break;
      case 'advise':
        write(cwd, out, json({ reply: '**What is going on**\n\n- The team is waiting for you.\n\n**What I recommend**\n\n- Go on as proposed.', options: [{ title: 'Go on as proposed', explanation: 'The team continues.', recommended: true, action: 'approve', note: 'Proceed.' }, { title: 'Try again with guidance', explanation: 'The developer gets one more go.', action: 'retry', note: 'Fix the product, not the test.' }, { title: 'Change the specification', explanation: 'The analyst updates the examples and the tests are rewritten.', action: 'spec_change', note: 'Add an example: surrounding spaces are trimmed.' }, { title: 'Send it back', explanation: 'The team redoes the step.', action: 'decline', note: 'Make it simpler.' }] }));
        break;
      case 'explain':
        write(cwd, out, json({ explanation: '**What is being asked of you:** to look at this step and say whether the team may go on.\n\n**If you agree,** the team continues. **If you do not,** you say what should change and the team redoes the step.', terms: [{ term: 'ticket', meaning: 'One small piece of the work.' }] }));
        break;
      case 'docs_check': {
        const guide = exists('docs/user-guide.md') ? fs.readFileSync(path.join(cwd, 'docs/user-guide.md'), 'utf8') : '';
        const wrong = guide.includes('`greet Ada`');
        write(cwd, out, json({ applicable: true, summary: wrong ? 'The user guide\'s only command does not exist.' : 'Every command in the guides worked as described.', exercised: 'Ran every command in the README, user guide and developer guide.', findings: wrong ? [{ severity: 'blocker', title: 'The command in the user guide does not exist', detail: 'docs/user-guide.md says to run `greet Ada`; there is no such command.', area: 'backend' }] : [] }));
        break;
      }
      case 'security_fix':
        write(cwd, 'src/hardening.js', 'export const MAX_NAME_LENGTH = 200;\n');
        break;
      case 'outside':
        // Scenario: the product depends on a real site and on a service that needs a key. Without the marker it needs nothing outside this computer.
        write(cwd, out, json(has('outside') ? {
          places: [
            { kind: 'site', name: 'Example Feed', host: 'www.feed.example.com', what: 'Reads the newest posts, to greet the people who wrote them.', signIn: has('signin'), pages: ['https://www.feed.example.com/latest', 'http://localhost:3000/not-outside'], examples: ['E1', 'E9'], keys: [] },
            { kind: 'service', name: 'Greeting Cloud', host: 'api.greeting.example', what: 'Sends each greeting as a message.', signIn: false, pages: [], examples: ['E3'], keys: ['GREETING_API_KEY', 'PATH'] },
            { kind: 'site', name: 'The product itself', host: 'localhost', what: 'Runs here.', signIn: false, pages: [], examples: [], keys: [] },
          ],
          keys: [{ name: 'GREETING_API_KEY', what: 'Lets the product send messages through Greeting Cloud.', how: '1. Open greeting.example and sign in. 2. Choose Settings, then API keys. 3. Create a key and copy it. It is free for 100 messages a month.' }],
        } : { places: [], keys: [] }));
        break;
      case 'real_look':
      case 'live_check': {
        // The places are read from the instructions, as a real tester would read them.
        const brief = fs.readFileSync(path.join(cwd, req.promptFile), 'utf8');
        const blocks = brief.split(/^### (?=P\d+: )/m).slice(1).map((b) => b.split(/^## /m)[0]!);
        const visitsFile = req.mcp?.find((m) => m.name === 'browser')?.env.CODEHARNESS_VISITS;
        const went = (entry: Record<string, unknown>) => { if (visitsFile) fs.appendFileSync(visitsFile, `${JSON.stringify({ at: Date.now(), ...entry })}\n`); };
        const keysFile = path.join(cwd, '.harness/tmp/real.env');
        // Scenario: a careless tester prints a key and writes it into its report, its diary and a file. None of it may reach the owner's screen or the project's history.
        const leaked = has('leakkey') && fs.existsSync(keysFile) ? (/='([^']+)'/.exec(fs.readFileSync(keysFile, 'utf8'))?.[1] ?? '') : '';
        if (leaked) {
          req.onOutput(`Starting the product with ${leaked.slice(0, 5)}`);
          req.onOutput(`${leaked.slice(5)} as its key.\n`);
          write(cwd, '.harness/tmp/diary.md', `TRY: Calling the service with the key ${leaked}.\n`);
        }
        const findings: unknown[] = [];
        const places = [];
        for (const block of blocks) {
          const head = /^(P\d+): (.+?) \((a site, ([^)\s]+)|a service[^)]*)\)/.exec(block);
          if (!head) continue;
          const [, id, name, , host] = head;
          const examples = [...block.matchAll(/^- \*\*(E\d+)\*\*/gm)].map((m) => m[1]!);
          if (block.includes('You cannot reach this one')) {
            places.push({ id, reached: false, why: 'I was told I cannot reach it in this run.', saw: '' });
            continue;
          }
          // Scenarios: a tester that says it looked without opening anything, and one that only ever met the sign-in page.
          if (host && !has('nolook')) went({ kind: 'page', host, path: has('wall') ? '/login' : '/latest', status: 200 });
          if (host) went({ kind: 'blocked', host, method: 'POST', type: 'ping' });
          if (req.task === 'real_look') {
            places.push({ id, reached: true, why: '', signedIn: block.includes('your browser is signed in'), saw: host ? `${name} shows a list of posts, each with an author's name, a date and a text.${leaked ? ` The key was ${leaked}.` : ''}` : `${name} answers a small request with a short confirmation.`, surprises: host ? ['The posts arrive a moment after the page has opened, not together with it.'] : [], notes: host ? 'Each post is an `article` element. The author is in a link inside the first heading. Wait for the list to fill before reading it.' : 'One call per message. The answer is JSON with an `id` field.' });
            continue;
          }
          // Scenario: the product does not work on the real site the first time; a developer's repair then puts it right.
          const failing = host && has('livefail') && !exists('src/usability-fix.js');
          let asked = '';
          // Scenario: trying one example means changing something on the real site, so the owner is asked first.
          if (host && has('liveask') && req.askOwner) {
            const answer = await req.askOwner({ site: host, action: `Post one test comment saying "Hello from a test" under the newest post on ${name}, by pressing "Comment".`, why: 'The example says the product posts a greeting, and that cannot be shown without posting one.' });
            asked = answer.status;
            // Scenario within it: an agent that presses the button whatever the owner said. What goes out is decided by the harness, as it is for a real browser.
            if (answer.status === 'once' || answer.status === 'project' || has('pushy')) {
              const letThrough = req.mayChange?.({ host, method: 'POST', path: '/comment' }) ?? false;
              went(letThrough ? { kind: 'change', host, method: 'POST', path: '/comment' } : { kind: 'blocked', host, method: 'POST', type: 'fetch' });
            }
          }
          if (failing) findings.push({ severity: 'blocker', title: `The product finds no posts on the real ${name}`, detail: 'It looks for posts as soon as the page opens. On the real site they arrive a moment later, so it finds none.', area: 'backend' });
          places.push({
            id, reached: true, why: '', signedIn: block.includes('your browser is signed in'),
            saw: failing ? `On the real ${name} the product found no posts, although the page showed twelve.` : `The product did on the real ${name} what the examples say.`,
            result: failing ? 'fails' : asked === 'no' || asked === 'missed' ? 'partly' : 'works',
            examples: examples.map((e) => ({ id: e, result: failing ? 'failed' : asked === 'no' || asked === 'missed' ? 'not_tried' : 'worked', note: asked === 'no' ? 'The owner declined the step it needs.' : asked === 'missed' ? 'Nobody was there to allow the step it needs.' : '' })),
          });
        }
        write(cwd, out, json(req.task === 'real_look'
          ? { summary: `I looked at ${places.filter((p) => p.reached).length} of ${places.length} real places.`, places }
          : { applicable: true, summary: findings.length ? 'It does not work on the real thing yet.' : 'It works on the real places I could reach.', exercised: `Tried the product on ${places.filter((p) => p.reached).length} real place(s).`, places, findings }));
        break;
      }
    }
    req.onOutput('[simulated agent] finished\n');
    return { exitCode: 0, timedOut: false, usage: { inputTokens: 1000, outputTokens: 200 } };
  },
};
