import { useState } from 'react';
import type { Project } from '../shared/types.ts';
import { api } from './api.ts';

/** The optional last step: put the finished project on GitHub as a pull request and look after it. */
export function PublishPanel({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const p = project.publish;
  const [repo, setRepo] = useState('');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const working = project.runs.some((r) => r.task === 'pr_fix' && r.status === 'running');

  const act = async (what: string, work: () => Promise<unknown>) => {
    setBusy(what);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
      onChanged();
    }
  };

  if (!p?.prNumber) {
    return (
      <section className="card">
        <h3>Publish to GitHub (optional)</h3>
        <ul>
          <li>The finished project is pushed to a GitHub repository and offered as a pull request, where you or others can review it.</li>
          <li>Use a repository that is empty or does not exist yet. A new one is created as private.</li>
          <li>It uses the GitHub sign-in of the <code>gh</code> tool on this computer. The harness stores no GitHub password.</li>
        </ul>
        <label className="field">
          <span>Repository, written as owner/name</span>
          <input value={repo} placeholder="my-account/my-product" onChange={(e) => setRepo(e.target.value)} />
        </label>
        <div className="actions"><button className="btn primary" disabled={!!busy || !repo.trim()} onClick={() => act('publish', () => api.publish(project.id, repo))}>{busy ? 'Publishing…' : 'Push and open a pull request'}</button></div>
        {error && <p className="bad-text pre-wrap">{error}</p>}
      </section>
    );
  }

  const failed = (p.checks ?? []).filter((c) => c.state === 'failed').length;
  const running = (p.checks ?? []).filter((c) => c.state === 'running').length;
  return (
    <section className={`card ${p.proposal ? 'now awaiting_approval' : ''}`}>
      <h3>Pull request on GitHub <span className={`pill ${p.state === 'merged' ? 'ok' : p.state === 'closed' ? 'off' : 'sev-medium'}`}>{p.state ?? 'open'}</span></h3>
      <p><a href={p.prUrl} target="_blank" rel="noreferrer">{p.repo} #{p.prNumber}</a></p>

      {p.proposal && (
        <div className="banner warn">
          <strong>The harness would fix this now:</strong> {p.proposal.summary}.
          <div className="actions">
            <button className="btn primary" disabled={!!busy || working} onClick={() => act('fix', () => api.publishFix(project.id))}>{busy === 'fix' || working ? 'A developer is working on it…' : 'Fix it and push'}</button>
            <button className="btn" disabled={!!busy || working} onClick={() => act('dismiss', () => api.publishDismiss(project.id))}>Leave it</button>
          </div>
          <small>A developer makes the fix, the project's own checks run on a clean copy, and only a passing fix is pushed.</small>
        </div>
      )}

      {p.checkedAt ? (
        <>
          <h4>Automatic checks on GitHub</h4>
          {(p.checks ?? []).length === 0 ? <p className="muted">This repository runs no automatic checks on pull requests.</p> : <p>{failed ? `${failed} failed. ` : ''}{running ? `${running} still running. ` : ''}{!failed && !running ? 'All passed. ' : ''}{(p.checks ?? []).map((c) => <span key={c.name} className={`pill ${c.state === 'passed' ? 'ok' : c.state === 'failed' ? 'bad' : 'off'}`}>{c.name}: {c.state}</span>)}</p>}
          <h4>Reviews and comments</h4>
          {(p.comments ?? []).length === 0 ? <p className="muted">None yet.</p> : (
            <ul className="findings">
              {(p.comments ?? []).map((c) => <li key={c.key}><span className={`pill ${c.mine ? 'ok' : 'off'}`}>{c.mine ? 'you' : c.author}</span> {c.body.slice(0, 400)}{!c.mine && <span className="muted small"> — shown only; the harness acts on your own comments, never on other people's.</span>}</li>)}
            </ul>
          )}
        </>
      ) : <p className="muted">Not looked at yet.</p>}

      <div className="actions">
        <button className="btn" disabled={!!busy || working} onClick={() => act('check', () => api.publishCheck(project.id))}>{busy === 'check' ? 'Looking…' : 'Look at it now'}</button>
        <button className="btn" disabled={!!busy || working} onClick={() => act('publish', () => api.publish(project.id, p.repo))} title="Pushes anything in the project folder that is not on GitHub yet.">Push again</button>
        <span className="muted small">{p.checkedAt ? `last looked ${new Date(p.checkedAt).toLocaleString()}` : ''}</span>
      </div>
      {error && <p className="bad-text pre-wrap">{error}</p>}
      {(p.log ?? []).length > 0 && (
        <details className="evidence">
          <summary>What the harness did, or would have done, by itself</summary>
          <ul className="findings">{[...(p.log ?? [])].reverse().map((l, i) => <li key={i}><span className={`pill ${l.mode === 'done' ? 'ok' : l.mode === 'failed' ? 'bad' : 'off'}`}>{l.mode === 'observed' ? 'only noted' : l.mode}</span> <span className="muted small">{new Date(l.at).toLocaleString()}</span> {l.text}</li>)}</ul>
        </details>
      )}
      <p className="muted small">The harness looks at open pull requests about every ten minutes. Whether it may also fix things by itself is set under Agents &amp; settings. Comments made on single lines of code are not read yet, only reviews and the general conversation.</p>
    </section>
  );
}
