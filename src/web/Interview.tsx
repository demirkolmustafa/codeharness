import { useState } from 'react';
import type { Project, Question } from '../shared/types.ts';

const OTHER = '__other__';
const UNSURE = '__unsure__';
const UNSURE_TEXT = "I don't know. Choose the most sensible option and tell me what you chose.";

interface Draft {
  /** The chosen option's text, OTHER, UNSURE, or '' when nothing is chosen yet. */
  choice: string;
  /** When several answers may apply: the options ticked, and whether "something else" is ticked too. */
  multi: boolean;
  picks: string[];
  other: boolean;
  note: string;
  noteOpen: boolean;
}

function startDraft(q: Question): Draft {
  const options = q.options ?? [];
  const suggested = q.recommended && options.includes(q.recommended) ? q.recommended : '';
  if (options.length === 0) return { choice: OTHER, multi: false, picks: [], other: false, note: q.recommended ?? '', noteOpen: true };
  return { choice: suggested, multi: !!q.multiple, picks: suggested ? [suggested] : [], other: false, note: '', noteOpen: false };
}

/** The text sent back for one question, or '' if it has not been answered. */
function answerOf(d: Draft): string {
  const note = d.note.trim();
  if (d.choice === UNSURE) return UNSURE_TEXT;
  if (d.multi) {
    // Several answers: each on a line of its own, so whoever reads them sees a list and not one long sentence.
    const all = [...d.picks, ...(d.other && note ? [note] : [])];
    if (all.length === 0) return '';
    const list = all.length === 1 ? all[0]! : all.map((a) => `- ${a}`).join('\n');
    return !d.other && note ? `${list}\nNote: ${note}` : list;
  }
  if (d.choice === OTHER) return note;
  if (!d.choice) return '';
  return note ? `${d.choice}\nNote: ${note}` : d.choice;
}

export function Interview({ project, onSubmit }: { project: Project; onSubmit: (answers: Record<string, string>, finish: boolean) => void }) {
  const pending = project.questions.filter((q) => q.answer === undefined);
  const earlier = project.questions.filter((q) => q.answer !== undefined);
  const round = pending[0]?.round ?? 1;
  const atSpec = pending[0]?.stage === 'spec';
  const atIdeas = pending[0]?.stage === 'ideas';
  const atBuild = pending[0]?.stage === 'build';
  const atChange = pending[0]?.stage === 'change';
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(pending.map((q) => [q.id, startDraft(q)])));
  const [showMissing, setShowMissing] = useState(false);
  const set = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id]!, ...patch } }));

  const answers = Object.fromEntries(pending.map((q) => [q.id, answerOf(drafts[q.id]!)]));
  const missing = pending.filter((q) => !answers[q.id]);
  const send = (finish: boolean) => {
    if (missing.length > 0) {
      setShowMissing(true);
      document.getElementById(`q-${missing[0]!.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    onSubmit(answers, finish);
  };

  return (
    <form className="interview" onSubmit={(e) => { e.preventDefault(); send(false); }}>
      <header className="iv-head">
        <h3>{atChange ? `About your request ${pending[0]?.request ?? ''}` : atBuild ? 'Before building starts: what only you can tell the team' : atIdeas ? 'About the ideas you chose to build now' : atSpec ? 'Decisions the specification needs from you' : 'The analyst has questions'}</h3>
        <p>
          {atBuild
            ? 'The developers read every ticket and listed what they will need from you. Answering now lets the build run without stopping to ask. Do not type passwords or API keys.'
            : atIdeas
            ? 'Each idea you chose opens a few decisions of its own. Your answers are written into the specification.'
            : atSpec
            ? 'Three agents looked at your brief from different angles and found points that could be read more than one way.'
            : round === 1
              ? 'Pick an answer for each question. A suggestion is already selected where the analyst had one; change it freely.'
              : 'These follow from your earlier answers.'}
        </p>
        <p className="iv-meta">Round {round} · {pending.length} question{pending.length === 1 ? '' : 's'} · {pending.length - missing.length} answered</p>
      </header>

      {earlier.length > 0 && (
        <details className="iv-earlier">
          <summary>Your {earlier.length} earlier answer{earlier.length === 1 ? '' : 's'}</summary>
          <dl>
            {earlier.map((q) => (
              <div key={q.id}><dt>{q.title ?? q.question}</dt><dd>{q.answer}</dd></div>
            ))}
          </dl>
        </details>
      )}

      {pending.map((q, i) => {
        const d = drafts[q.id]!;
        const options = q.options ?? [];
        const unanswered = showMissing && !answers[q.id];
        return (
          <section key={q.id} id={`q-${q.id}`} className={`iv-q ${unanswered ? 'missing' : ''}`}>
            <div className="iv-num">{i + 1}</div>
            <div className="iv-body">
              {q.title && <h4>{q.title}</h4>}
              {q.context && <p className="iv-context">{q.context}</p>}
              <p className={q.title ? 'iv-question' : 'iv-question solo'}>{q.question}</p>
              {q.why && <p className="iv-why"><span>Why it matters</span> {q.why}</p>}

              {options.length > 0 && d.multi && (
                <div className="iv-options" role="group" aria-label={q.title ?? q.question}>
                  <p className="iv-multi-hint">Tick every one that applies.</p>
                  {options.map((o) => {
                    const on = d.choice !== UNSURE && d.picks.includes(o);
                    return (
                      <label key={o} className={`iv-opt ${on ? 'on' : ''}`}>
                        <input type="checkbox" checked={on} onChange={() => set(q.id, { choice: '', picks: on ? d.picks.filter((x) => x !== o) : [...(d.choice === UNSURE ? [] : d.picks), o] })} />
                        <span className="iv-opt-text">{o}</span>
                        {o === q.recommended && <span className="iv-rec">Suggested</span>}
                      </label>
                    );
                  })}
                  <label className={`iv-opt quiet ${d.other && d.choice !== UNSURE ? 'on' : ''}`}>
                    <input type="checkbox" checked={d.other && d.choice !== UNSURE} onChange={() => set(q.id, { choice: '', other: !d.other, noteOpen: !d.other || d.noteOpen })} />
                    <span className="iv-opt-text">Something else</span>
                  </label>
                  <label className={`iv-opt quiet ${d.choice === UNSURE ? 'on' : ''}`}>
                    <input type="checkbox" checked={d.choice === UNSURE} onChange={() => set(q.id, d.choice === UNSURE ? { choice: '' } : { choice: UNSURE, picks: [], other: false })} />
                    <span className="iv-opt-text">I don't know, you decide and tell me</span>
                  </label>
                </div>
              )}
              {options.length > 0 && !d.multi && (
                <div className="iv-options" role="radiogroup" aria-label={q.title ?? q.question}>
                  {options.map((o) => (
                    <label key={o} className={`iv-opt ${d.choice === o ? 'on' : ''}`}>
                      <input type="radio" name={q.id} checked={d.choice === o} onChange={() => set(q.id, { choice: o })} />
                      <span className="iv-opt-text">{o}</span>
                      {o === q.recommended && <span className="iv-rec">Suggested</span>}
                    </label>
                  ))}
                  <label className={`iv-opt quiet ${d.choice === OTHER ? 'on' : ''}`}>
                    <input type="radio" name={q.id} checked={d.choice === OTHER} onChange={() => set(q.id, { choice: OTHER, noteOpen: true })} />
                    <span className="iv-opt-text">Something else</span>
                  </label>
                  <label className={`iv-opt quiet ${d.choice === UNSURE ? 'on' : ''}`}>
                    <input type="radio" name={q.id} checked={d.choice === UNSURE} onChange={() => set(q.id, { choice: UNSURE })} />
                    <span className="iv-opt-text">I don't know, you decide and tell me</span>
                  </label>
                </div>
              )}
              {options.length > 1 && (
                <button type="button" className="link iv-switch" onClick={() => set(q.id, d.multi ? { multi: false, choice: d.picks[0] ?? '', other: false } : { multi: true, picks: d.choice && d.choice !== OTHER && d.choice !== UNSURE ? [d.choice] : [], other: d.choice === OTHER, choice: d.choice === UNSURE ? UNSURE : '' })}>
                  {d.multi ? 'Only one applies' : 'More than one applies'}
                </button>
              )}

              {d.choice !== UNSURE && (d.noteOpen || d.choice === OTHER || (d.multi && d.other)) ? (
                <textarea
                  rows={options.length === 0 ? 3 : 2}
                  value={d.note}
                  autoFocus={options.length > 0}
                  onChange={(e) => set(q.id, { note: e.target.value })}
                  placeholder={d.choice === OTHER || (d.multi && d.other) ? 'Your answer, in your own words' : 'Anything to add to your choice (optional)'}
                  aria-label={d.choice === OTHER || (d.multi && d.other) ? 'Your answer' : 'Note'}
                />
              ) : (
                (d.multi ? d.picks.length > 0 : d.choice) && d.choice !== UNSURE && <button type="button" className="iv-link" onClick={() => set(q.id, { noteOpen: true })}>Add a note to this answer</button>
              )}
              {options.length === 0 && (
                <label className="iv-unsure">
                  <input type="checkbox" checked={d.choice === UNSURE} onChange={(e) => set(q.id, { choice: e.target.checked ? UNSURE : OTHER })} /> I don't know, you decide and tell me
                </label>
              )}
              {unanswered && <p className="iv-missing">This one still needs an answer.</p>}
            </div>
          </section>
        );
      })}

      <footer className="iv-foot">
        <button className="btn primary">Send {pending.length === 1 ? 'answer' : `${pending.length} answers`}</button>
        <button type="button" className="btn" title="The team stops asking. Anything still unsettled is written down as an assumption for you to review." onClick={() => send(true)}>Send and stop asking</button>
        <span className="muted small">More questions may follow. They continue until nothing is left to assume.</span>
      </footer>
    </form>
  );
}
