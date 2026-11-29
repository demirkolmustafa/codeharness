import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AdviceAction, Project } from '../shared/types.ts';
import { readable } from '../shared/readable.ts';
import { api } from './api.ts';

const BUTTON: Record<AdviceAction, string> = { approve: 'Approve with this', decline: 'Send this back to the team', retry: 'Retry with this guidance', rewrite_tests: 'Have the QA engineer rewrite the tests', spec_change: 'Change the specification like this', none: '' };

const STARTERS = ['Where does my project stand, and is anything at risk?', 'What should I be paying attention to right now?', 'Is the plan still the best way to reach what I described?'];

/** The owner's advisor: a conversation beside the project, with a button on every option it lays out. */
export function AdvisorPanel({ project, onChanged, onClose }: { project: Project; onChanged: () => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [council, setCouncil] = useState(false);
  const messages = project.advisor ?? [];
  const thinking = project.runs.some((r) => r.task === 'advise' && r.status === 'running') || (messages.at(-1)?.from === 'owner' && sending);
  const waitingForAnswer = messages.at(-1)?.from === 'owner';
  // Only a new message moves the view, and only inside this panel: the start of a new answer is brought
  // to the top so it can be read from its first line. Nothing else ever scrolls for the reader.
  const body = useRef<HTMLDivElement>(null);
  const seen = useRef(-1);
  useEffect(() => {
    const el = body.current;
    if (!el || messages.length === seen.current) return;
    const first = seen.current === -1;
    seen.current = messages.length;
    const last = el.querySelector<HTMLElement>('.msg:last-of-type');
    if (first || !last || messages.at(-1)?.from === 'owner') el.scrollTop = el.scrollHeight;
    else el.scrollTop = Math.max(0, last.offsetTop - el.offsetTop - 8);
  }, [messages.length]);

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setError('');
    setSending(true);
    try {
      await api.askAdvisor(project.id, question, council);
      setText('');
      setCouncil(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
      onChanged();
    }
  };
  const act = async (messageId: string, index: number, action: AdviceAction) => {
    if (action === 'spec_change' && !window.confirm('Change the approved specification as the advisor proposes?\n\nThe analyst will update the examples and a QA engineer will rewrite the affected tests. The specification gets a new version number.')) return;
    setError('');
    try {
      await api.actOnAdvice(project.id, messageId, index);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    onChanged();
  };

  return (
    <aside className="advisor" aria-label="Advisor">
      <div className="advisor-head">
        <div><strong>Your advisor</strong><small className="muted">Reads the whole project. Changes nothing. You decide.</small></div>
        <button type="button" className="link" onClick={onClose}>Hide</button>
      </div>
      <div className="advisor-body" ref={body} tabIndex={0}>
        {messages.length === 0 && (
          <div className="advisor-empty">
            <p className="muted">Ask anything about this project, at any time: what is going on, what your options are, what it would do in your place. It may suggest changing the specification; nothing happens unless you press a button.</p>
            {STARTERS.map((s) => <button key={s} type="button" className="chip" disabled={sending} onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.from} ${m.failed ? 'failed' : ''}`}>
            {m.from === 'owner' ? <p>{m.text}</p> : <Markdown remarkPlugins={[remarkGfm]}>{readable(m.text)}</Markdown>}
            {m.voices && m.voices.length > 0 && (
              <details className="evidence voices">
                <summary>The {m.voices.length} separate viewpoints it heard</summary>
                {m.voices.map((v) => <p key={v.voice}><strong>The {v.voice}:</strong> {v.position} <span className="muted">Would choose: {v.wouldChoose} Risk if ignored: {v.risk}</span></p>)}
              </details>
            )}
            {m.options && m.options.length > 0 && (
              <div className="advice-options">
                {m.options.map((o, i) => (
                  <div key={i} className={`advice ${o.recommended ? 'recommended' : ''} ${m.chosen === i ? 'chosen' : ''}`}>
                    <div className="advice-title">{o.title}{o.recommended && <span className="pill ok">recommended</span>}{m.chosen === i && <span className="pill off">you chose this</span>}</div>
                    {o.explanation && <p>{o.explanation}</p>}
                    {o.note && o.action !== 'none' && <p className="muted small">What the team will be told: “{o.note}”</p>}
                    {o.action !== 'none' && m.chosen === undefined && <button type="button" className={`btn small ${o.recommended ? 'primary' : ''}`} disabled={thinking} onClick={() => act(m.id, i, o.action)}>{BUTTON[o.action]}</button>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {(thinking || waitingForAnswer) && <div className="msg advisor thinking">Reading the project and thinking… this can take a few minutes. You can keep using the page.</div>}
      </div>
      {error && <p className="bad-text small advisor-error">{error}</p>}
      <form className="advisor-input" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <textarea rows={2} value={text} placeholder="Ask your advisor…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(text); } }} />
        <button className="btn primary" disabled={sending || thinking || waitingForAnswer || !text.trim()}>Ask</button>
      </form>
      <label className="advisor-council" title="For a hard decision. A sceptic, a pragmatist and a critic are asked separately first, on your reviewer, planner and security roles, and the advisor then says where they disagree. Four agent runs instead of one, and it takes longer.">
        <input type="checkbox" checked={council} onChange={(e) => setCouncil(e.target.checked)} /> Big decision: hear three other viewpoints first (4 runs)
      </label>
    </aside>
  );
}
