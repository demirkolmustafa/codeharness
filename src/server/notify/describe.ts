import { ROLE_INFO } from '../../shared/pipeline.ts';
import type { Project } from '../../shared/types.ts';
import { waitMs } from '../engine/approvals.ts';
import type { NoticeMode } from './store.ts';

export interface Described {
  key: string;
  text: string;
  mode: NoticeMode;
}

/** Markdown reads badly in a chat message: keep the words, drop the marks. */
export const plain = (markdown: string): string =>
  markdown
    .replace(/^#{1,6}\s+(.*)$/gm, (_, h: string) => h.toUpperCase())
    .replace(/^\*\*([^*]+)\*\*:?[ \t]*$/gm, (_, h: string) => h.toUpperCase()) // a line that is only a bold lead-in is a heading too
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[ \t]*[-*][ \t]+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/**
 * Does this project need its owner right now, and what may they do about it
 * from a phone? Returns nothing when the team is simply working.
 *
 * From a phone the owner may approve an ordinary step, ask for changes, and
 * answer a developer's request for information. Anything that stopped for a
 * reason that applies at every autonomy level (a sensitive ticket, a
 * specification change, a new dependency, a serious security finding), and
 * anything that needs choices to be ticked, is announced only: those need the
 * full screen.
 */
export function describe(project: Project, allowApprove: boolean): Described | undefined {
  const head = `${project.name}${project.demo ? ' (demo)' : ''}`;
  // An agent that waits for permission waits only minutes, so this comes before anything else the project is waiting for.
  const asking = project.approvals?.find((a) => a.status === 'pending');
  if (asking) {
    return {
      key: `permission:${asking.id}`,
      mode: 'view',
      text: `${head}\nThe ${ROLE_INFO[asking.role].title} asks for your permission.\n\nIt wants to change something on ${asking.site}. In its own words: \u201c${clip(asking.action, 500)}\u201d\n\nIt waits about ${Math.max(1, Math.round(waitMs() / 60_000))} minutes, then carries on without this step. Open the harness on your computer to allow it or to say no.`,
    };
  }
  if (project.status === 'awaiting_approval' && project.gate) {
    const g = project.gate;
    // The approval's own identity: other work may go on while it waits, and must not make it look like a new one.
    const key = `approval:${g.id ?? `${g.stage}:${g.ticketId ?? ''}:${g.title}`}`;
    const choosing = (g.stage === 'ideas' && project.ideas && !project.ideas.decided) || (g.stage === 'improve' && !g.ticketId && project.refactoring && !project.refactoring.decided);
    const mode: NoticeMode = g.escalation?.kind === 'question' ? 'answer' : g.escalation || g.reasons?.length || choosing || !allowApprove ? 'view' : 'approve';
    const tail =
      mode === 'answer'
        ? 'Reply to this message with your answer. Do not send passwords or API keys.'
        : mode === 'view'
          ? choosing
            ? 'This one has choices to tick. Open the harness on your computer to decide.'
            : 'This one needs the full picture. Open the harness on your computer to decide.'
          : 'Use the buttons below, or open the harness for the details.';
    const advisorHint = mode === 'answer' ? '\n\nTo ask your advisor first, send me a separate message (not a reply to this one).' : '';
    const questions = g.escalation?.questions?.length ? `\n\n${g.escalation.questions.map((q, i) => `${i + 1}. ${q.question}${q.example ? ` (for example: ${q.example})` : ''}`).join('\n')}` : '';
    return { key, mode, text: `${head}\n${g.title}\n\n${clip(plain(g.simple?.explanation ?? g.summary), 2600)}${questions}\n\n${tail}${advisorHint}` };
  }
  if (project.status === 'awaiting_answers') {
    const open = project.questions.filter((q) => q.answer === undefined);
    return { key: `answers:${project.stage}:${open.map((q) => q.id).join(',')}`, mode: 'view', text: `${head}\nThe team has ${open.length} question(s) for you.\n\nOpen the harness on your computer to answer them.` };
  }
  if (project.status === 'failed') return { key: `failed:${project.stage}:${project.error ?? ''}`.slice(0, 300), mode: 'view', text: `${head}\nThe team stopped with a problem.\n\n${clip(project.error ?? 'No details were recorded.', 1200)}\n\nOpen the harness to look at it and retry.` };
  if (project.status === 'done' && project.publish?.proposal) return { key: `pr:${project.publish.proposal.key}`.slice(0, 300), mode: 'view', text: `${head}\nThe pull request needs attention.\n\nThe harness would fix this now: ${project.publish.proposal.summary}.\n\nOpen the harness to say yes or to leave it.` };
  if (project.status === 'done') return { key: 'done', mode: 'view', text: `${head}\nFinished. Everything is in the main version in the project folder.` };
  return undefined;
}
