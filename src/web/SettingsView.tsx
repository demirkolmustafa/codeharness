import { ToolsCard } from './Tools.tsx';
import { GlobalLessons } from './Lessons.tsx';
import { Guidelines } from './Guidelines.tsx';
import { TelegramSettings } from './TelegramSettings.tsx';
import { ProviderKeys } from './ProviderKeys.tsx';
import { useState } from 'react';
import { ROLE_INFO } from '../shared/pipeline.ts';
import { ROLE_ADVICE, recommendSetup } from '../shared/recommend.ts';
import { DRAFT_TIMINGS, PR_REACTIONS, AGENTS, ROLES, TIERS, VOICES, type AgentId, type Meta, type RoleAssignment, type Settings, type Tier, type TierModels, type Voice } from '../shared/types.ts';
import { AgentBadge } from './AgentBadge.tsx';
import { api } from './api.ts';

const CLI_IDS = ['claude', 'codex', 'gemini', 'opencode'] as const;

const VOICE_INFO: Record<Voice, { title: string; plain: string }> = {
  ultracave: { title: 'Ultracave (default)', plain: 'Maximum compression: fragments, one word where one is enough, each fact stated once.' },
  caveman: { title: 'Caveman', plain: 'Terse but grammatical: answer first, no pleasantries or filler.' },
  normal: { title: 'Normal', plain: 'No compression. Easiest to follow if you like reading run logs.' },
};

const TIER_INFO: Record<Tier, { title: string; plain: string }> = {
  strong: { title: 'Strongest', plain: 'for decisions and judging' },
  balanced: { title: 'Balanced', plain: 'for building' },
  fast: { title: 'Fastest', plain: 'for runs that repeat many times' },
};

const envToText = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n');
const textToEnv = (text: string) =>
  Object.fromEntries(text.split('\n').map((l) => l.trim()).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));

export function SettingsView({ meta, onSaved }: { meta: Meta; onSaved: () => void }) {
  const [settings, setSettings] = useState<Settings>(meta.settings);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');
  const [updating, setUpdating] = useState<string>();
  const [updated, setUpdated] = useState<Record<string, { ok: boolean; output: string; version?: string }>>({});
  async function update(id: string) {
    setUpdating(id);
    try {
      const r = await api.updateAgent(id);
      setUpdated((u) => ({ ...u, [id]: r }));
      onSaved(); // re-read versions, model lists and warnings
    } catch (err) {
      setUpdated((u) => ({ ...u, [id]: { ok: false, output: (err as Error).message } }));
    }
    setUpdating(undefined);
  }

  const edit = (fn: (draft: Settings) => void) => {
    const draft = structuredClone(settings);
    fn(draft);
    setSettings(draft);
    setState('idle');
  };

  async function save() {
    setState('saving');
    setError('');
    try {
      await api.saveSettings(settings);
      setState('saved');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  }

  const label = (id: AgentId) => meta.agents.find((a) => a.id === id)?.label ?? id;
  const same = (a: RoleAssignment, b: RoleAssignment) => a.agent === b.agent && a.model === b.model;

  // A plain function, not a component, so typing in a field does not remount it.
  const assignmentEditor = (value: RoleAssignment, onChange: (fn: (a: RoleAssignment) => void) => void) => {
    const profiles = settings.profiles.filter((p) => p.agent === value.agent);
    return (
      <div className="assign">
        <select value={value.agent} onChange={(e) => onChange((a) => { a.agent = e.target.value as AgentId; a.profile = ''; })}>
          {AGENTS.map((a) => <option key={a} value={a}>{label(a)}{meta.agents.find((x) => x.id === a)?.available ? '' : ' (not found)'}</option>)}
        </select>
        <select value={value.profile ?? ''} onChange={(e) => onChange((a) => { a.profile = e.target.value; })} title="Which account to use">
          <option value="">Default sign-in</option>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <input value={value.model} list={`models-${value.agent}`} placeholder="model (agent default)" onChange={(e) => onChange((a) => { a.model = e.target.value.trim(); })} />
      </div>
    );
  };

  const tiersFor = (id: AgentId): TierModels => settings.tiers?.[id] ?? meta.agents.find((a) => a.id === id)?.suggestedTiers ?? { strong: '', balanced: '', fast: '' };
  const installed = meta.agents.filter((a) => a.available && a.id !== 'mock');
  const applyRecommended = () => {
    const rec = recommendSetup(installed.map((a) => a.id), Object.fromEntries(installed.map((a) => [a.id, tiersFor(a.id)])));
    if (rec) edit((d) => { d.roles = rec.roles; d.fallbacks = rec.fallbacks; d.tiers = Object.fromEntries(installed.map((a) => [a.id, tiersFor(a.id)])); });
  };

  return (
    <div className="page">
      <h1>Agents &amp; settings</h1>
      {meta.agents.map((a) => (
        <datalist key={a.id} id={`models-${a.id}`}>
          {(a.models ?? []).map((m) => <option key={m.id} value={m.id}>{m.description}</option>)}
        </datalist>
      ))}

      <p className="muted">Limits and consumption for each account are on the <a href="#/usage">Accounts &amp; usage</a> page.</p>

      <section className="card">
        <h3>Coding agents on this computer</h3>
        <p className="muted">
          The harness does not hold the sign-in for any of these. Each agent is a separate program that you install and sign in to yourself;
          the harness starts it and gives it instructions.
        </p>
        <table className="table">
          <thead><tr><th>Agent</th><th>Status</th><th>Command</th><th>Extra arguments</th></tr></thead>
          <tbody>
            {CLI_IDS.map((id) => {
              const status = meta.agents.find((a) => a.id === id);
              return (
                <tr key={id}>
                  <td><div className="with-badge"><AgentBadge agent={id} size={22} /><strong>{status?.label ?? id}</strong></div><div className="muted small">{status?.hint}</div></td>
                  <td>
                    {status?.available ? <span className="pill ok">Found {status.version}</span> : <span className="pill off">Not found</span>}
                    {status?.missingFlags && status.missingFlags.length > 0 && (
                      <div className="banner error small">This version does not list options the harness uses ({status.missingFlags.join(', ')}). It may not work. {status.newerVersion ? 'Update it.' : 'The tool may have changed; tell the harness developer.'}</div>
                    )}
                    {status?.warning && <div className="banner error small">{status.warning}</div>}
                    {status?.newerVersion && (
                      <div className="muted small">
                        Update available: {status.newerVersion}.{' '}
                        <button className="btn small" disabled={updating !== undefined} onClick={() => update(id)} title={`Runs: ${status.updateCommand}`}>{updating === id ? 'Updating…' : 'Update now'}</button>
                        <div>This runs <code>{status.updateCommand}</code> on this computer.</div>
                      </div>
                    )}
                    {updated[id] && <pre className={`log short ${updated[id]!.ok ? '' : 'failed'}`}>{updated[id]!.ok ? `Updated. Now ${updated[id]!.version ?? 'installed'}.` : 'The update did not succeed.'}{updated[id]!.output ? `\n\n${updated[id]!.output}` : ''}</pre>}
                  </td>
                  <td><input value={settings.agents[id].command} onChange={(e) => edit((d) => { d.agents[id].command = e.target.value; })} /></td>
                  <td><input value={settings.agents[id].extraArgs.join(' ')} placeholder="optional" onChange={(e) => edit((d) => { d.agents[id].extraArgs = e.target.value.split(/\s+/).filter(Boolean); })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h3>Accounts</h3>
        <p className="muted">
          An account is a separate sign-in for one agent tool. Each one is told to keep its login in its own folder through an
          environment variable, one <code>NAME=value</code> per line. Claude Code reads <code>CLAUDE_CONFIG_DIR</code> and Codex
          reads <code>CODEX_HOME</code>; for other tools check their documentation. After adding an account, sign in once in a
          terminal with the same variable set.
        </p>
        <div className="banner warn">
          Check each provider's terms before using several accounts of the same service to get past usage limits. Some providers
          may not allow it; that has not been verified here. Falling back from one provider to a different one carries no such question.
        </div>
        {settings.profiles.map((p, i) => (
          <div key={i} className="profile">
            <input value={p.label} placeholder="Name, e.g. Claude personal" onChange={(e) => edit((d) => { d.profiles[i]!.label = e.target.value; })} />
            <select value={p.agent} onChange={(e) => edit((d) => { d.profiles[i]!.agent = e.target.value as AgentId; })}>
              {CLI_IDS.map((a) => <option key={a} value={a}>{label(a)}</option>)}
            </select>
            <textarea rows={2} value={envToText(p.env)} placeholder="CLAUDE_CONFIG_DIR=/Users/you/.claude-second" onChange={(e) => edit((d) => { d.profiles[i]!.env = textToEnv(e.target.value); })} />
            <button className="btn small" onClick={() => edit((d) => { const id = d.profiles[i]!.id; d.profiles.splice(i, 1); for (const r of ROLES) { if (d.roles[r].profile === id) d.roles[r].profile = ''; d.fallbacks[r] = d.fallbacks[r].filter((f) => f.profile !== id); } })}>Remove</button>
          </div>
        ))}
        <button className="btn" onClick={() => edit((d) => { d.profiles.push({ id: `p-${Date.now().toString(36)}`, label: '', agent: 'claude', env: {} }); })}>Add account</button>
      </section>

      <section className="card">
        <h3>Recommended setup</h3>
        <p className="muted">
          First say which model of each tool to use for three kinds of work. The boxes are pre-filled from each tool's own model list where it
          gives one; click a box to see that list, or type a name. Empty means the tool's own default. Then press the button to assign every role.
        </p>
        {installed.length === 0 && <p className="muted">No agent tool was found on this computer.</p>}
        {installed.length > 0 && (
          <table className="table">
            <thead><tr><th>Tool</th>{TIERS.map((t) => <th key={t}>{TIER_INFO[t].title}<div className="muted small" style={{ textTransform: 'none', letterSpacing: 0 }}>{TIER_INFO[t].plain}</div></th>)}</tr></thead>
            <tbody>
              {installed.map((a) => (
                <tr key={a.id}>
                  <td><div className="with-badge"><AgentBadge agent={a.id} size={22} /><strong>{a.label}</strong></div><div className="muted small">{(a.models ?? []).length ? `${a.models!.length} models listed by the tool` : 'This version does not list its models; type a name or leave empty'}</div></td>
                  {TIERS.map((t) => (
                    <td key={t}><input value={tiersFor(a.id)[t]} list={`models-${a.id}`} placeholder="tool default" onChange={(e) => edit((d) => { d.tiers = { ...d.tiers, [a.id]: { ...tiersFor(a.id), [t]: e.target.value.trim() } }; })} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="actions">
          <button className="btn primary" disabled={installed.length === 0} onClick={applyRecommended}>Apply recommended setup</button>
          <button className="btn" onClick={() => api.meta(true).then(onSaved)}>Check tools again</button>
          <span className="muted small">Fills in "Who does what" below. Nothing is saved until you press Save settings.</span>
        </div>
        <p className="muted small">
          The recommendation follows three rules of thumb: the strongest model where a mistake is expensive and runs are few, a balanced one for building, a fast one where
          runs repeat; and whoever checks work uses a different tool from whoever produced it. These are judgements, not measurements, and a tool listing a model does not
          guarantee your subscription includes it: use "Check now" on the Accounts &amp; usage page to test.
        </p>
      </section>

      <section className="card">
        <h3>Who does what</h3>
        <p className="muted">
          Pick an agent, account and model for each role. Leave the model empty to use the agent's own default; for OpenCode write it
          as <code>provider/model</code>. A <strong>fallback</strong> takes over when the account above it reaches its usage limit.
        </p>
        {ROLES.map((role, i) => (
          <div key={role}>
          {(i === 0 || ROLE_INFO[ROLES[i - 1]!].group !== ROLE_INFO[role].group) && <div className="role-group">{ROLE_INFO[role].group}</div>}
          <div className="role">
            <div><strong>{ROLE_INFO[role].title}</strong><div className="muted small">{ROLE_INFO[role].plain}</div><div className="muted small advice">Suggested: {TIER_INFO[ROLE_ADVICE[role].tier].title.toLowerCase()} model. {ROLE_ADVICE[role].why}</div></div>
            <div>
              {assignmentEditor(settings.roles[role], (fn) => edit((d) => fn(d.roles[role])))}
              {settings.fallbacks[role].map((f, i) => (
                <div key={i} className="fallback">
                  <span className="muted small">then</span>
                  {assignmentEditor(f, (fn) => edit((d) => fn(d.fallbacks[role][i]!)))}
                  <button className="btn small" onClick={() => edit((d) => { d.fallbacks[role].splice(i, 1); })}>Remove</button>
                </div>
              ))}
              {settings.fallbacks[role].length < 5 && <button className="btn small" onClick={() => edit((d) => { d.fallbacks[role].push({ agent: d.roles[role].agent, model: '', profile: '' }); })}>Add fallback</button>}
            </div>
          </div>
          </div>
        ))}
        {(['backend', 'frontend', 'devops'] as const).some((d) => same(settings.roles[d], settings.roles.reviewer)) && <div className="banner warn">A developer and the code reviewer use the same agent and model. A reviewer on a different model tends to catch more, because it does not share the developer's blind spots. The same goes for the penetration tester and the security auditor.</div>}
      </section>

      <section className="card">
        <h3>How agents talk while working</h3>
        <p className="muted">
          Agents narrate as they work, and every word of that narration is paid for. A compressed style cuts it down. This only affects
          their working commentary, which you see in a run's log. <strong>Everything you read or answer is always written in plain language</strong>:
          questions, documents, reports, findings and approval summaries, as well as code and comments.
        </p>
        {VOICES.map((v) => (
          <label key={v} className={`choice ${settings.agentVoice === v ? 'selected' : ''}`}>
            <input type="radio" name="voice" checked={settings.agentVoice === v} onChange={() => edit((d) => { d.agentVoice = v; })} />
            <span><strong>{VOICE_INFO[v].title}</strong><small>{VOICE_INFO[v].plain}</small></span>
          </label>
        ))}
        <p className="muted small">The compressed styles follow the approach of the open-source Caveman project. The rules are in <code>playbook/style/</code> and can be edited.</p>
      </section>

      <section className="card">
        <h3>After a project is published as a pull request</h3>
        <p className="muted">This is the one place where the harness may start work that nobody asked for at that moment: when a check fails on GitHub, or when you leave a comment on the pull request.</p>
        {PR_REACTIONS.map((m) => (
          <label key={m} className={`choice ${(settings.prReaction ?? 'observe') === m ? 'selected' : ''}`}>
            <input type="radio" name="prReaction" checked={(settings.prReaction ?? 'observe') === m} onChange={() => edit((d) => { d.prReaction = m; })} />
            <span>
              <strong>{m === 'off' ? 'Do not look' : m === 'observe' ? 'Look, and tell me what it would do' : 'Look, and fix by itself'}</strong>
              <small>{m === 'off' ? 'The pull request is only looked at when you press the button.' : m === 'observe' ? 'It writes down what it would fix and waits for you to say so. Start here.' : 'A developer fixes it, the project\'s own checks run, and a passing fix is pushed without asking. This spends your agents\' allowance on its own.'}</small>
            </span>
          </label>
        ))}
        <p className="muted small">It only ever acts on failed checks and on comments from your own GitHub account, never on other people's.</p>
      </section>

      <section className="card">
        <h3>Using several models well</h3>
        <label className={`choice ${settings.modelCascade !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.modelCascade !== false} onChange={(e) => edit((d) => { d.modelCascade = e.target.checked; })} />
          <span>
            <strong>Cheaper models first</strong>
            <small>A developer's first attempt at a ticket uses the fast model of its tool, the second the balanced one, later ones the strongest. Most tickets pass early, so the expensive model is used only where it is needed. This only applies to tools whose three tiers are filled in above; roles that judge (analyst, architect, reviewer, advisor) always keep the model you gave them.</small>
          </span>
        </label>
        <label className={`choice ${settings.secondOpinions !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.secondOpinions !== false} onChange={(e) => edit((d) => { d.secondOpinions = e.target.checked; })} />
          <span>
            <strong>A second opinion before you are stopped</strong>
            <small>When a stuck ticket is blamed on its test or on the specification, and when a security finding is rated critical or high, the Code reviewer's model is asked as well. A disagreement about a stuck ticket goes back to the developer instead of to you; a disagreement about a finding is shown to you and never lowers it. One extra run each time.</small>
          </span>
        </label>
        <label className={`choice ${settings.twoPartReview !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.twoPartReview !== false} onChange={(e) => edit((d) => { d.twoPartReview = e.target.checked; })} />
          <span>
            <strong>Review every ticket twice over</strong>
            <small>One reviewer checks only that the ticket does what the specification asks. A second checks only how the code is written: the project's own standards, plus twelve well-known signs of code that will be hard to change. Kept apart so that neither hides the other. This roughly doubles the review runs per ticket.</small>
          </span>
        </label>
        <label className={`choice ${settings.blockedReports !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.blockedReports !== false} onChange={(e) => edit((d) => { d.blockedReports = e.target.checked; })} />
          <span>
            <strong>Explain every block without being asked</strong>
            <small>When the team is blocked, your advisor reads the project and writes why, and what you can do, as cards with buttons. It is there when you open the page. Costs one run of the advisor's model each time something blocks.</small>
          </span>
        </label>
        <label className={`choice ${settings.selfRepair !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.selfRepair !== false} disabled={settings.blockedReports === false} onChange={(e) => edit((d) => { d.selfRepair = e.target.checked; })} />
          <span>
            <strong>Let the team try the advisor's fix once by itself</strong>
            <small>If the advisor recommends trying again with a precise instruction, or having the QA engineer re-check a test, the team does that once before stopping for you. It never changes the specification, spends money or approves anything on its own. You see afterwards what it tried. Needs the setting above.</small>
          </span>
        </label>
        <label className={`choice ${settings.webResearch !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.webResearch !== false} onChange={(e) => edit((d) => { d.webResearch = e.target.checked; })} />
          <span>
            <strong>Let researchers use the internet</strong>
            <small>The steps whose job is to look things up (the market research and the check of facts before the design) may search the web and read pages. Without this they can only report from memory, and everything they show you is marked as not verified. Works with Claude Code and Codex; with Gemini and OpenCode it depends on what those tools allow by themselves. No other agent is let onto the web.</small>
          </span>
        </label>
        <label className={`choice ${settings.marketResearch !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.marketResearch !== false} onChange={(e) => edit((d) => { d.marketResearch = e.target.checked; })} />
          <span>
            <strong>Look at the market before specifying</strong>
            <small>After your first answers, three researchers look at similar products, open-source projects the team could build on, and what users complain about. You then sort the features they found into now, later or not for us, and the analyst's further questions build on that. Adds three agent runs per project, once. It needs a tool that can reach the internet; if it cannot, everything it shows you is marked as not verified.</small>
          </span>
        </label>
        <label className={`choice ${settings.sideTasks !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.sideTasks !== false} onChange={(e) => edit((d) => { d.sideTasks = e.target.checked; })} />
          <span>
            <strong>Give me a list to work on while the team builds</strong>
            <small>When building starts, you get a short list of things only you can decide or prepare: a name, colours, a logo, wording, accounts to open. The team never waits for it and builds with placeholders. Whatever you have decided when building ends is put into the product before testing; anything later becomes a request for the next version. Adds one agent run per project, and one more each time you press "Suggest some".</small>
          </span>
        </label>
        <label className={`choice ${settings.realChecks !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.realChecks !== false} onChange={(e) => edit((d) => { d.realChecks = e.target.checked; })} />
          <span>
            <strong>Check the product on the real thing</strong>
            <small>The team's tests run against copies of outside sites and services, and a copy can be wrong. With this on, the architect lists the real sites and services the product depends on, a tester looks at them before the work is planned, and a tester tries the finished product on them in the Test stage. Every proof then says whether it was shown on the real thing or on a copy only. A site needs the browser tool below; a service may need a key, which you store on the project's page. Where neither is there, the project's page says plainly that nothing was checked. Adds one agent run after the design, and one more before planning and in each round of testing when the product depends on something outside.</small>
          </span>
        </label>
        <label className={`choice ${settings.confirmVision !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.confirmVision !== false} onChange={(e) => edit((d) => { d.confirmVision = e.target.checked; })} />
          <span>
            <strong>Ask "did I understand your vision correctly?"</strong>
            <small>After the questions and before the brief, the analyst says back in a few sentences what it understood: who it is for, what it does, what sets it apart, what it leaves out. You confirm it or edit the words. Adds one agent run and one stop per project.</small>
          </span>
        </label>
        <label className={`choice ${settings.designTwice !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.designTwice !== false} onChange={(e) => edit((d) => { d.designTwice = e.target.checked; })} />
          <span>
            <strong>Design the core three ways before choosing</strong>
            <small>Three designers, who do not see each other's work, each design the heart of the product in a different direction. The architect compares them and picks, and you see all three. Adds three agent runs per project, once.</small>
          </span>
        </label>
        <label className={`choice ${settings.research !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.research !== false} onChange={(e) => edit((d) => { d.research = e.target.checked; })} />
          <span>
            <strong>Look things up before designing</strong>
            <small>Before the architect chooses the technology, an agent reads the current official documentation and writes down what it found, with the address of each page. Adds one agent run per project. It needs a tool that can reach the internet; if it cannot, the notes say so clearly.</small>
          </span>
        </label>
        <label className={`choice ${settings.mutationTesting !== false ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.mutationTesting !== false} onChange={(e) => edit((d) => { d.mutationTesting = e.target.checked; })} />
          <span>
            <strong>Check that the tests really test</strong>
            <small>After a ticket passes, up to four small deliberate faults are put into its code, one at a time, to see whether any test notices. A fault nobody notices is handed to the developer to write a sharper test for. This runs the project's tests several more times per ticket, so it adds minutes on a project with slow tests; it uses one extra agent run only when a fault goes unnoticed.</small>
          </span>
        </label>
        <p className="muted small">
          Two things happen without a switch. A ticket the planner marks as hard is built twice, by the developer role's first choice and its fallback, and the better build is kept; this needs a fallback
          to be set for that role. And a ticket is reviewed by a different company's model than the one that built it, whenever the Code reviewer role or its fallback offers one.
        </p>
      </section>

      <section className="card">
        <h3>Starting tickets before their turn</h3>
        <p className="muted">A ticket normally waits until the tickets it depends on are merged. It can be started earlier as a draft, which is then brought up to date. Earlier is faster, and wastes more when the dependency turns out different.</p>
        {DRAFT_TIMINGS.map((m) => (
          <label key={m} className={`choice ${(settings.draftTiming ?? 'early') === m ? 'selected' : ''}`}>
            <input type="radio" name="draftTiming" checked={(settings.draftTiming ?? 'early') === m} onChange={() => edit((d) => { d.draftTiming = m; })} />
            <span>
              <strong>{m === 'off' ? 'Never' : m === 'checked' ? 'Once the dependency has passed its checks' : 'As soon as the dependency starts being built'}</strong>
              <small>{m === 'off' ? 'Every ticket waits for its turn. No allowance is spent on work that may be redone.' : m === 'checked' ? 'While a finished ticket waits for your approval, the tickets that depend on it are built on top of it. Little is redone.' : 'A spare agent starts the dependent ticket alongside its dependency, working from the shared definitions. It is checked and repaired once the dependency is merged, so expect a repair round on most of these. Needs "Agents working at the same time" to be 2 or more. Drafting while you decide also stays on.'}</small>
            </span>
          </label>
        ))}
        <p className="muted small">In every case nothing drafted is merged or shown for approval before its turn, and drafting stops when an account the builders use is more than 70% full.</p>
      </section>

      <GlobalLessons />

      <ToolsCard settings={settings} edit={edit} />

      <Guidelines />

      <TelegramSettings />

      <ProviderKeys opencodeInstalled={!!meta.agents.find((a) => a.id === 'opencode')?.available} onChanged={onSaved} />

      <section className="card">
        <h3>What agents can reach</h3>
        <label className={`choice ${settings.shieldCredentials ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.shieldCredentials} onChange={(e) => edit((d) => { d.shieldCredentials = e.target.checked; })} />
          <span>
            <strong>Keep unrelated credentials away from agents and tests</strong>
            <small>
              Your terminal often holds keys for cloud accounts, source hosting, databases and your SSH agent. With this on, agents start without them, and a project's
              own test commands start with no credentials at all. Each tool keeps its own sign-in. Every run's log lists the names that were withheld.
              {' '}An <code>ANTHROPIC_API_KEY</code> set in your terminal is never passed to Claude Code, even with this off: it would make Claude bill that key per use
              and ignore your subscription. To use a key on purpose, put it in an account profile or in the list below.
            </small>
          </span>
        </label>
        <label className={`choice ${settings.codexSandboxNetwork ? 'selected' : ''}`}>
          <input type="checkbox" checked={!!settings.codexSandboxNetwork} onChange={(e) => edit((d) => { d.codexSandboxNetwork = e.target.checked; })} />
          <span>
            <strong>Let Codex use the network inside its sandbox</strong>
            <small>
              Codex keeps its agent in a sandbox with no network, so the agent cannot start a local test server or a browser to try its own work. That is safe, and the
              harness runs every check itself afterwards anyway. Turn this on only if Codex developers keep working blind: it also lets the agent reach the internet.
            </small>
          </span>
        </label>
        <label className="field">
          <span>Variables to pass through anyway (names, separated by spaces)</span>
          <input value={settings.passThroughEnv.join(' ')} placeholder="for example MY_TEST_API_KEY" onChange={(e) => edit((d) => { d.passThroughEnv = e.target.value.split(/[\s,]+/).filter(Boolean); })} />
        </label>
        <p className="muted small">
          This removes credentials from what agents are started with. It is not a sandbox: an agent can still read files in your home folder. Codex runs in its own sandbox;
          for the others, run the harness inside a container or virtual machine if you need a hard boundary.
        </p>
      </section>

      <section className="card">
        <h3>Limits</h3>
        <div className="row five">
          <label className="field">
            <span>Fix attempts per ticket before asking you</span>
            <input type="number" min={1} max={10} value={settings.maxFixAttempts} onChange={(e) => edit((d) => { d.maxFixAttempts = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Minutes before a single agent run is stopped</span>
            <input type="number" min={1} max={240} value={settings.runTimeoutMinutes} onChange={(e) => edit((d) => { d.runTimeoutMinutes = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span title="How many tickets may be built side by side. Spare agents write the next tickets' tests ahead, and while a finished ticket waits for your approval, the tickets that depend on it are drafted on top of it. That extra work stops when an account the builders use is more than 70% full.">Agents working at the same time</span>
            <input type="number" min={1} max={8} value={settings.parallelAgents} onChange={(e) => edit((d) => { d.parallelAgents = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Most interview rounds per stage</span>
            <input type="number" min={1} max={20} value={settings.maxQuestionRounds} onChange={(e) => edit((d) => { d.maxQuestionRounds = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Switch account when a usage window is this full (%)</span>
            <input type="number" min={50} max={100} value={Math.round(settings.switchThreshold * 100)} onChange={(e) => edit((d) => { d.switchThreshold = Math.min(100, Math.max(50, Number(e.target.value))) / 100; })} />
          </label>
          <label className="field">
            <span>Minutes to rest an account after a limit, if the tool gives no reset time</span>
            <input type="number" min={1} max={10080} value={settings.limitCooldownMinutes} onChange={(e) => edit((d) => { d.limitCooldownMinutes = Number(e.target.value); })} />
          </label>
        </div>
        <label className={`choice ${settings.preferSoonestReset ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.preferSoonestReset} onChange={(e) => edit((d) => { d.preferSoonestReset = e.target.checked; })} />
          <span><strong>Use first the account whose allowance resets soonest</strong><small>Applies among accounts with the same tool and model. Allowance left over at a reset is lost, so it is spent first.</small></span>
        </label>
        <label className={`choice ${settings.waitForReset ? 'selected' : ''}`}>
          <input type="checkbox" checked={settings.waitForReset} onChange={(e) => edit((d) => { d.waitForReset = e.target.checked; })} />
          <span>
            <strong>When every account is at its limit, wait for a reset and carry on</strong>
            <small>
              Instead of stopping for you, the project pauses until the earliest account is usable again, up to{' '}
              <input className="inline-num" type="number" min={1} max={168} value={settings.maxWaitHours} onClick={(e) => e.preventDefault()} onChange={(e) => edit((d) => { d.maxWaitHours = Number(e.target.value); })} /> hour(s).
              The harness must stay running; if it is restarted during the wait, press Retry.
            </small>
          </span>
        </label>
        <p className="muted small">
          <strong>Agents working at the same time:</strong> with more than 1, tickets that do not depend on each other and do not touch the same files are built side by side,
          and so are the testers. Each agent gets its own copy of the code; merging still happens one at a time. It is faster, not cheaper, and one account drains proportionally
          faster. To give each agent its own account, add accounts above and list them as fallbacks for a role <em>with the same tool and model</em> as its first choice.
        </p>
        <p className="muted small">Project folders: <code>{meta.workspacesDir}</code> · Harness data: <code>{meta.home}</code></p>
      </section>

      {error && <div className="banner error">{error}</div>}
      <div className="actions">
        <button className="btn primary" onClick={save} disabled={state === 'saving'}>{state === 'saving' ? 'Saving…' : 'Save settings'}</button>
        {state === 'saved' && <span className="muted">Saved.</span>}
      </div>
    </div>
  );
}
