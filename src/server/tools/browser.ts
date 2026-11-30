import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserToolSettings } from '../../shared/tools.ts';
import type { McpServer } from '../agents/adapter.ts';
import { runProcess } from '../agents/process.ts';
import { HOME } from '../core/store.ts';

/**
 * The browser tool is Microsoft's Playwright MCP server. The version is fixed,
 * because its options and tool names change between releases: this one was run
 * and checked (options, the guard below, where pictures are saved) before it
 * was written down here.
 */
export const BROWSER_TOOL = '@playwright/mcp@0.0.86';
const GUARD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../tooling/browser-guard.ts');
/** The one browser profile the owner signs in to. Kept with the harness's own data, away from their everyday browser. */
export const BROWSER_PROFILE = path.join(HOME, 'tools', 'browser-profile');
/** Sites on this computer, where an agent may always change things: that is where the product under test runs. */
const LOCAL = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'];

/** A tool the agent must not be handed, because it runs the agent's own code inside the browser tool and so could lift the guard. */
export const BROWSER_FORBIDDEN = ['browser_run_code_unsafe'];

export function browserServer(settings: BrowserToolSettings, shotsDir: string, changeHosts: string[]): McpServer {
  const signedIn = settings.profile === 'signed_in';
  fs.mkdirSync(shotsDir, { recursive: true });
  if (signedIn) fs.mkdirSync(BROWSER_PROFILE, { recursive: true });
  return {
    name: 'browser',
    command: 'npx',
    args: [
      '-y', BROWSER_TOOL,
      '--init-page', GUARD,
      '--output-dir', shotsDir,
      ...(signedIn ? ['--browser', 'chrome', '--user-data-dir', BROWSER_PROFILE] : ['--isolated']),
      // A signed-in browser is shown: sites treat a hidden browser with suspicion, and the owner should see what is done in their name.
      ...(signedIn || settings.show ? [] : ['--headless']),
    ],
    env: { CODEHARNESS_CHANGE_HOSTS: [...LOCAL, ...changeHosts].join(',') },
    forbidden: BROWSER_FORBIDDEN,
  };
}

/** Where the everyday Chrome program lives, for the owner to sign in with. Undefined if it cannot be found. */
export function chromePath(): string | undefined {
  const candidates = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : process.platform === 'win32'
      ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'];
  return candidates.find((c) => fs.existsSync(c));
}

/**
 * Start the browser tool exactly as an agent would get it and ask it what it
 * can do. Proves on this computer that the tool can be downloaded, starts, and
 * accepts the guard, without spending any agent's allowance.
 */
export async function checkBrowserTool(settings: BrowserToolSettings): Promise<{ ok: boolean; message: string; tools?: string[] }> {
  fs.mkdirSync(HOME, { recursive: true });
  const dir = fs.mkdtempSync(path.join(HOME, 'tool-check-'));
  const server = browserServer({ ...settings, profile: 'clean', show: false }, path.join(dir, 'shots'), []);
  const hello = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'codeharness-check', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  ].map((m) => JSON.stringify(m)).join('\n') + '\n';
  try {
    // Closing its input makes the tool exit once it has answered.
    const res = await runProcess(server.command, server.args, { cwd: dir, stdin: hello, timeoutMs: 180_000, env: { ...process.env, ...server.env } });
    const answers = res.output.split('\n').flatMap((line) => { try { return [JSON.parse(line) as { id?: number; result?: { serverInfo?: { name?: string; version?: string }; tools?: { name: string }[] } }]; } catch { return []; } });
    const tools = answers.find((a) => a.id === 2)?.result?.tools?.map((t) => t.name);
    const info = answers.find((a) => a.id === 1)?.result?.serverInfo;
    if (!tools?.length) return { ok: false, message: `The browser tool did not answer. ${res.timedOut ? 'It was stopped after three minutes; the first start downloads it, so check the internet connection and try again.' : `It said: ${res.output.trim().split('\n').slice(-3).join(' ').slice(0, 400) || 'nothing'}`}` };
    return { ok: true, message: `The browser tool started and offers ${tools.length} actions (${info?.name ?? 'server'} ${info?.version ?? ''}). This shows the tool runs on this computer. Whether it can open a browser window is shown the first time an agent uses it.`, tools };
  } catch (err) {
    return { ok: false, message: `The browser tool could not be started: ${err instanceof Error ? err.message : String(err)}. It needs Node.js and the "npx" command.` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
