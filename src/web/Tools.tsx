import { useState } from 'react';
import { ROLE_INFO } from '../shared/pipeline.ts';
import { CAN_WITHHOLD_ACTIONS, DEFAULT_TOOLS, TOOL_AGENTS } from '../shared/tools.ts';
import { ROLES, type Project, type Settings } from '../shared/types.ts';
import { api } from './api.ts';

const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode', mock: 'the simulated agent' };

/** Which abilities beyond files and commands the agents are handed, and who gets them. */
export function ToolsCard({ settings, edit }: { settings: Settings; edit: (fn: (draft: Settings) => void) => void }) {
  const browser = settings.tools?.browser ?? DEFAULT_TOOLS.browser;
  const [check, setCheck] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const change = (fn: (b: typeof browser) => void) => edit((d) => { d.tools ??= structuredClone(DEFAULT_TOOLS); fn(d.tools.browser); });
  const run = (name: string, work: () => Promise<unknown>) => { setBusy(name); setError(''); work().catch((e: Error) => setError(e.message)).finally(() => setBusy('')); };
  // A role gets the browser only if the coding tool it is assigned to can be handed one.
  const cannot = browser.roles.filter((r) => !TOOL_AGENTS.browser.includes(settings.roles[r].agent) || (browser.profile === 'signed_in' && !CAN_WITHHOLD_ACTIONS.includes(settings.roles[r].agent)));

  return (
    <section className="card">
      <h3>Tools the agents can use</h3>
      <p className="muted small">
        By default an agent can read and write files and run commands. Here you hand chosen roles more: tools that let them use the product the way a person does.
        The first is a real browser. Control of Mac apps and of a phone simulator will be added here in the same way; they are not built yet.
      </p>

      <label className={`choice ${browser.enabled ? 'selected' : ''}`}>
        <input type="checkbox" checked={browser.enabled} onChange={(e) => change((b) => { b.enabled = e.target.checked; })} />
        <span>
          <strong>A real browser</strong>
          <small>The agent opens pages, reads them, clicks, types and takes pictures, in a browser the harness starts for it. You see the pictures beside its diary. The first use downloads the browser tool from the internet (Microsoft's Playwright), which needs Node.js on this computer.</small>
        </span>
      </label>

      {browser.enabled && (
        <>
          <p><strong>Who gets it</strong></p>
          <div className="tool-roles">
            {ROLES.map((r) => (
              <label key={r}>
                <input type="checkbox" checked={browser.roles.includes(r)} onChange={(e) => change((b) => { b.roles = e.target.checked ? [...new Set([...b.roles, r])] : b.roles.filter((x) => x !== r); })} />
                {ROLE_INFO[r].title}
              </label>
            ))}
          </div>
          <p className="muted small">Testers are the natural choice. Developers can have it too, but every agent in a browser is slower, and with the signed-in browser they take turns.</p>
          {cannot.length > 0 && (
            <p className="banner warn small">
              {cannot.map((r) => `${ROLE_INFO[r].title} (on ${NAMES[settings.roles[r].agent] ?? settings.roles[r].agent})`).join(', ')} will work without a browser.{' '}
              {browser.profile === 'signed_in'
                ? 'The signed-in browser is only handed to Claude Code, because only there can the harness withhold the one action that could lift the block on changes.'
                : 'The harness can hand a browser to Claude Code and Codex so far; Gemini and OpenCode are not wired up yet.'}
            </p>
          )}

          <p><strong>Which browser</strong></p>
          <label className={`choice ${browser.profile === 'clean' ? 'selected' : ''}`}>
            <input type="radio" name="browser-profile" checked={browser.profile === 'clean'} onChange={() => change((b) => { b.profile = 'clean'; })} />
            <span><strong>A clean one each time</strong><small>Every agent gets a fresh, signed-out browser that is thrown away afterwards. Several agents can each have their own. Right for a product that runs on your own computer and needs no account elsewhere.</small></span>
          </label>
          <label className={`choice ${browser.profile === 'signed_in' ? 'selected' : ''}`}>
            <input type="radio" name="browser-profile" checked={browser.profile === 'signed_in'} onChange={() => change((b) => { b.profile = 'signed_in'; })} />
            <span><strong>One you signed in to</strong><small>Agents use a browser profile you signed in to once, so they see what a signed-in person sees on a real site. It is kept apart from your everyday browser. One agent at a time can use it, so agents take turns, and its window is always shown.</small></span>
          </label>

          {browser.profile === 'clean' && (
            <label className="row-check">
              <input type="checkbox" checked={browser.show} onChange={(e) => change((b) => { b.show = e.target.checked; })} /> Show the browser window while an agent uses it (otherwise it works out of sight; you still get the pictures)
            </label>
          )}

          {browser.profile === 'signed_in' && (
            <div className="banner warn">
              <strong>Before you sign in anywhere</strong>
              <ol className="tool-steps">
                <li>Use an account made for testing, not your own. If a site restricts an account for automated use, it should not be yours.</li>
                <li>Check the site's rules. Many sites forbid automated use in their terms; that risk is yours to weigh.</li>
                <li>Agents can read everything this browser is signed in to. Sign in only to what the tests need.</li>
                <li>Changes on real sites stay blocked. An agent that needs to make one asks you on the project's page, and waits a few minutes for your answer. You can allow that one step, unlock the site for the project, or say no.</li>
              </ol>
              <button type="button" className="btn" disabled={busy !== ''} onClick={() => run('open', () => api.openTestingBrowser())}>{busy === 'open' ? 'Opening…' : 'Open the testing browser to sign in'}</button>
              <span className="muted small"> Sign in, then close that window. Needs Google Chrome. Save these settings first.</span>
            </div>
          )}

          <p>
            <button type="button" className="btn" disabled={busy !== ''} onClick={() => run('check', () => api.checkBrowserTool().then(setCheck))}>{busy === 'check' ? 'Checking… the first time can take a minute' : 'Check that the browser tool works here'}</button>
          </p>
          {check && <p className={`small ${check.ok ? 'ok-text' : 'bad-text'}`}>{check.message}</p>}
          {error && <p className="bad-text small">{error}</p>}
          <p className="muted small">
            What the harness enforces, whatever an agent is told: reading is always allowed; anything that would change something is let through only to this computer, to sites you unlocked, and for a few minutes to a site where you allowed one step. This covers ordinary web requests. It does not cover connections a page keeps open, so treat it as a brake, not a wall. What agents are told about the browser can be read and changed under "The agents' guidelines" → "Rules shared by several agents" → "You have a real browser".
          </p>
        </>
      )}
    </section>
  );
}

/** The sites, other than this computer, where agents with a browser may change things for this project. */
export function ChangeHosts({ project, onChanged, always }: { project: Project; onChanged: () => void; always?: boolean }) {
  const [text, setText] = useState((project.changeHosts ?? []).join(', '));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const used = project.runs.some((r) => r.tools?.includes('browser'));
  if (!used && !(project.changeHosts ?? []).length) return always ? <p className="muted">Nothing to set for this project yet. If agents are handed a real browser, the sites where they may change things are chosen here.</p> : null;
  const save = () => api.setChangeHosts(project.id, text.split(/[,\s]+/).filter(Boolean)).then((p) => { setText((p.changeHosts ?? []).join(', ')); setNote('Saved. It applies from the next agent that is handed a browser.'); setError(''); onChanged(); }).catch((e: Error) => { setError(e.message); setNote(''); });
  return (
    <section className="card">
      <h3>Where agents may change things with their browser</h3>
      <p className="muted small">
        Agents on this project are handed a real browser. They may read any page, and change things on this computer, where the product under test runs. On every other site, anything that would change something (posting, sending, saving a setting) is blocked.
        An agent that needs to change something elsewhere asks you at the top of this page when the moment comes. To let them act on a site without asking each time, name it here. Name only sites and accounts you are willing to have changed.
      </p>
      <label className="field">
        <span>Sites where changes are allowed, separated by commas (leave empty for none)</span>
        <input value={text} onChange={(e) => { setText(e.target.value); setNote(''); }} placeholder="for example: staging.example.com" />
      </label>
      <button type="button" className="btn" onClick={() => void save()}>Save</button>
      {note && <span className="ok-text small"> {note}</span>}
      {error && <p className="bad-text small">{error}</p>}
    </section>
  );
}
