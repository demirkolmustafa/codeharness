import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Point the harness at a throwaway directory before any module reads its paths.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codeharness-test-'));
process.env.CODEHARNESS_HOME = path.join(root, 'home');
process.env.CODEHARNESS_WORKSPACES = path.join(root, 'workspaces');
process.env.CODEHARNESS_MOCK_DELAY_MS = '0';
process.env.CODEHARNESS_MOCK_IDEAS = '0';
process.env.CODEHARNESS_DEFAULT_AGENTS = '1'; // one agent at a time unless a test asks for more, so the order of events is fixed
process.env.CODEHARNESS_DEFAULT_MARKET = '0'; // market research only where a test switches it on
process.env.CODEHARNESS_DEFAULT_BLOCKED = '0'; // blocked reports and self-repair only where a test switches them on
process.env.CODEHARNESS_DEFAULT_VISION = '0'; // the vision check only where a test switches it on
process.env.CODEHARNESS_DEFAULT_SIDE = '0'; // the owner's side list only where a test switches it on
process.env.CODEHARNESS_DEFAULT_REAL = '0'; // the steps that go to real sites and services only where a test switches them on
