import { STAGE_INFO } from '../shared/pipeline.ts';
import { useCallback, useEffect, useState } from 'react';
import type { Meta } from '../shared/types.ts';
import { api, onServerEvent, type ProjectSummary } from './api.ts';
import { NewProject } from './NewProject.tsx';
import { ProjectView } from './ProjectView.tsx';
import { SettingsView } from './SettingsView.tsx';
import { EvalsView } from './EvalsView.tsx';
import { UsageView } from './UsageView.tsx';
import { STATUS_LABEL } from './labels.ts';

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const [meta, setMeta] = useState<Meta>();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    api.projects().then(setProjects).catch((e: Error) => setError(e.message));
  }, []);
  const refreshMeta = useCallback(() => {
    api.meta().then(setMeta).catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    refresh();
    refreshMeta();
    return onServerEvent((e) => (e.type === 'project' ? refresh() : e.type === 'accounts' ? refreshMeta() : undefined));
  }, [refresh, refreshMeta]);

  const projectId = hash.startsWith('#/p/') ? hash.slice(4) : undefined;
  const view = hash === '#/settings' ? 'settings' : hash === '#/usage' ? 'usage' : hash === '#/evals' ? 'evals' : hash === '#/new' ? 'new' : projectId ? 'project' : 'home';

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/">CodeHarness</a>
        <a className="btn primary block" href="#/new">New project</a>
        <nav>
          <div className="nav-title">Projects</div>
          {projects.length === 0 && <p className="muted small">No projects yet.</p>}
          {/* What waits for the owner comes first; what is healthy takes the least room. */}
          {[...projects].sort((a, b) => Number(needsOwner(b)) - Number(needsOwner(a))).map((p) => (
            <a key={p.id} href={`#/p/${p.id}`} className={`nav-item ${p.id === projectId ? 'active' : ''} ${needsOwner(p) ? 'needs' : ''}`}>
              <span className="nav-name">{p.name}</span>
              <span className={`dot ${p.status}`} title={STATUS_LABEL[p.status]} />
            </a>
          ))}
        </nav>
        <a className={`nav-item bottom ${view === 'usage' ? 'active' : ''}`} href="#/usage">
          <span>Accounts &amp; usage</span>
          {meta?.accounts.some((a) => a.limitedUntil && new Date(a.limitedUntil) > new Date()) && <span className="dot failed" title="An account has reached its limit" />}
        </a>
        <a className={`nav-item ${view === 'evals' ? 'active' : ''}`} href="#/evals">Evals</a>
        <a className={`nav-item ${view === 'settings' ? 'active' : ''}`} href="#/settings">Agents &amp; settings</a>
      </aside>
      <main className="main">
        {error && <div className="banner error">{error}</div>}
        {view === 'settings' && meta && <SettingsView meta={meta} onSaved={refreshMeta} />}
        {view === 'usage' && meta && <UsageView meta={meta} onChanged={refreshMeta} />}
        {view === 'evals' && <EvalsView />}
        {view === 'new' && <NewProject meta={meta} />}
        {view === 'project' && projectId && <ProjectView key={projectId} id={projectId} />}
        {view === 'home' && <Home meta={meta} projects={projects} />}
      </main>
    </div>
  );
}

const needsOwner = (p: ProjectSummary) => p.status === 'awaiting_approval' || p.status === 'awaiting_answers' || p.status === 'failed' || (p.status === 'done' && !!p.publish?.proposal);
const waitingFor = (p: ProjectSummary) =>
  p.status === 'awaiting_approval' ? (p.gate?.title ?? 'An approval') : p.status === 'awaiting_answers' ? `${p.questions.filter((q) => q.answer === undefined).length} question(s) from the team` : p.status === 'done' ? 'The pull request needs attention' : 'Stopped with a problem';

function Home({ meta, projects }: { meta?: Meta; projects: ProjectSummary[] }) {
  const real = meta?.agents.filter((a) => a.id !== 'mock' && a.available) ?? [];
  const hasProjects = projects.length > 0;
  const waiting = projects.filter(needsOwner);
  const working = projects.filter((p) => p.status === 'running' || p.status === 'idle');
  const quiet = projects.filter((p) => p.status === 'done' && !needsOwner(p));
  return (
    <div className="page narrow">
      {hasProjects && (
        <div className={`card ${waiting.length ? 'now awaiting_approval' : ''}`}>
          <h3>{waiting.length ? `Waiting for you (${waiting.length})` : 'Nothing is waiting for you'}</h3>
          {waiting.map((p) => (
            <a key={p.id} className="home-row" href={`#/p/${p.id}`}>
              <strong>{p.name}</strong>
              <span>{waitingFor(p)}</span>
              <span className={`pill status ${p.status}`}>{p.status === 'failed' ? 'Look at it' : p.status === 'awaiting_answers' ? 'Answer' : p.gate?.escalation?.kind === 'question' ? 'Answer' : 'Decide'}</span>
            </a>
          ))}
          {working.length > 0 && <p className="muted small home-working">The team is working on: {working.map((p, i) => <span key={p.id}>{i > 0 && ', '}<a href={`#/p/${p.id}`}>{p.name}</a> ({STAGE_INFO[p.stage].title.toLowerCase()})</span>)}.</p>}
          {quiet.length > 0 && (
            <details className="evidence">
              <summary>{quiet.length} finished project(s)</summary>
              {quiet.map((p) => <a key={p.id} className="home-row" href={`#/p/${p.id}`}><strong>{p.name}</strong><span className="muted">Finished</span></a>)}
            </details>
          )}
        </div>
      )}
      <h1>Your software team</h1>
      <p className="lead">
        You are the product owner. Describe what you want; a team of AI agents interviews you, writes the specification,
        designs the architecture, builds it in small tested steps, reviews its own work and audits it for security. You
        approve as much or as little as you choose.
      </p>
      <div className="card">
        <h3>Getting started</h3>
        <ol className="steps-list">
          <li>
            <strong>Connect agents.</strong>{' '}
            {meta ? (real.length > 0 ? `${real.map((a) => a.label).join(', ')} detected on this computer.` : 'No coding agent was found on this computer yet.') : 'Checking…'}{' '}
            <a href="#/settings">Agents &amp; settings</a>
          </li>
          <li>
            <strong>Try a demo project.</strong> It uses simulated agents, costs nothing, and shows every stage in about a minute.
          </li>
          <li>
            <strong>Start a real project</strong> once you have assigned an agent to each role.
          </li>
        </ol>
        <a className="btn primary" href="#/new">{hasProjects ? 'New project' : 'Create your first project'}</a>
      </div>
    </div>
  );
}
