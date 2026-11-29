import { useEffect, useState } from 'react';
import type { Project } from '../shared/types.ts';
import { api } from './api.ts';

/** What the team learned on this project. Every later developer and QA engineer is given these. */
export function LessonsCard({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const lessons = project.lessons ?? [];
  const [note, setNote] = useState('');
  if (lessons.length === 0) return null;
  const act = (lessonId: string, action: 'remove' | 'promote') =>
    api.editLesson(project.id, lessonId, action).then(() => { setNote(action === 'promote' ? 'Added to the lessons used in every project.' : ''); onChanged(); }).catch((e: Error) => setNote(e.message));
  return (
    <section className="card">
      <h3>Lessons the team has learned ({lessons.length})</h3>
      <p className="muted small">Each came out of something that went wrong on this project. Every developer and QA engineer who works on it from now on is given them. Remove one if it is wrong.</p>
      <ul className="findings">
        {lessons.map((l) => (
          <li key={l.id} className="lesson">
            <span>{l.text} <span className="muted small">— from {l.source}</span></span>
            <span className="lesson-actions">
              <button type="button" className="link" title="Give this lesson to the team on every project, not only this one." onClick={() => act(l.id, 'promote')}>Use in every project</button>
              <button type="button" className="link" onClick={() => act(l.id, 'remove')}>Remove</button>
            </span>
          </li>
        ))}
      </ul>
      {note && <p className="muted small">{note}</p>}
    </section>
  );
}

/** Lessons the owner carries into every project. */
export function GlobalLessons() {
  const [lessons, setLessons] = useState<{ id: string; text: string; from: string }[]>([]);
  useEffect(() => { api.globalLessons().then(setLessons).catch(() => undefined); }, []);
  return (
    <section className="card">
      <h3>Lessons used in every project</h3>
      {lessons.length === 0 ? (
        <p className="muted">None yet. When a project's team learns something that applies everywhere, press "Use in every project" next to it on that project's Progress tab.</p>
      ) : (
        <ul className="findings">
          {lessons.map((l) => (
            <li key={l.id} className="lesson">
              <span>{l.text} <span className="muted small">— learned on {l.from}</span></span>
              <span className="lesson-actions"><button type="button" className="link" onClick={() => api.removeGlobalLesson(l.id).then(setLessons)}>Remove</button></span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">They are kept in <code>lessons.json</code> in the harness's folder and can be edited by hand.</p>
    </section>
  );
}
