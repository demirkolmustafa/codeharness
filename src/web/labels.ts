import type { ProjectStatus, TicketStatus } from '../shared/types.ts';

export const STATUS_LABEL: Record<ProjectStatus, string> = {
  idle: 'Starting next step',
  running: 'Agents working',
  awaiting_answers: 'Needs your answers',
  awaiting_approval: 'Needs your approval',
  failed: 'Blocked',
  done: 'Finished',
};

export const TICKET_LABEL: Record<TicketStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  awaiting_approval: 'Awaiting approval',
  done: 'Done',
  blocked: 'Blocked',
};
