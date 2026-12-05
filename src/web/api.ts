import type { Guideline, GuidelineEntry } from '../shared/guidelines.ts';
import type { NotifyStatus } from '../shared/notify.ts';
import type { ProviderStatus } from '../shared/providers.ts';
import type { Autonomy, DiaryLine, IdeaDecision, Meta, Project, ServerEvent, Settings } from '../shared/types.ts';

/** What the page may know about a stored key: that it is there. Never the key. */
export interface KeyView {
  keys: { name: string; set: boolean; ending?: string; at?: string }[];
  leaks: { at: string; name: string; file: string }[];
}
export type RealEditInput =
  | { action: 'check'; place: string; check: boolean }
  | { action: 'remove'; place: string }
  | { action: 'add'; kind: 'site' | 'service'; name: string; host: string; what: string; signIn: boolean; pages: string[] };

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface EvalCaseView {
  id: string;
  name: string;
  demo: boolean;
  createdAt: string;
  ticket: { id: string; title: string; discipline: string; examples: string[] };
  summaries: { config: string; runs: number; passed: number; medianSeconds: number; averageTokens: number; askedForHelp: number; lastRun: string }[];
}

export type ProjectSummary = Omit<Project, 'runs'>;
export interface ProjectDetail {
  project: Project;
  docs: string[];
}

export const api = {
  meta: (refresh = false) => call<Meta>('GET', `/api/meta${refresh ? '?refresh=1' : ''}`),
  saveSettings: (s: Settings) => call<Settings>('PUT', '/api/settings', s),
  clearLimit: (key: string) => call<{ ok: boolean }>('POST', `/api/accounts/${encodeURIComponent(key)}/clear-limit`, {}),
  checkAccount: (key: string, afterReset = false) => call<{ ok: boolean; reported: boolean; model: string; output: string; free?: boolean }>('POST', `/api/accounts/${encodeURIComponent(key)}/check`, { afterReset }),
  useReset: (key: string) => call<{ outcome: string; message: string; stillLimited: boolean }>('POST', `/api/accounts/${encodeURIComponent(key)}/use-reset`, {}),
  updateAgent: (id: string) => call<{ ok: boolean; output: string; version?: string; newerVersion: string | null }>('POST', `/api/agents/${id}/update`, {}),
  providers: () => call<ProviderStatus[]>('GET', '/api/providers'),
  setProvider: (id: string, body: { key?: string; baseUrl?: string }) => call<ProviderStatus[]>('PUT', `/api/providers/${id}`, body),
  removeProvider: (id: string) => call<ProviderStatus[]>('POST', `/api/providers/${id}/remove`, {}),
  testProvider: (id: string) => call<{ ok: boolean; message: string; providers: ProviderStatus[] }>('POST', `/api/providers/${id}/test`, {}),
  notify: () => call<NotifyStatus>('GET', '/api/notify'),
  connectTelegram: (token: string) => call<NotifyStatus>('POST', '/api/notify/telegram', { token }),
  disconnectTelegram: () => call<NotifyStatus>('POST', '/api/notify/telegram/remove', {}),
  notifyOptions: (allowApprove: boolean) => call<NotifyStatus>('POST', '/api/notify/options', { allowApprove }),
  notifyTest: () => call<NotifyStatus>('POST', '/api/notify/test', {}),
  evals: () => call<{ cases: EvalCaseView[]; job: { caseId: string; done: number; total: number } | null }>('GET', '/api/evals'),
  runEval: (id: string, repeats: number) => call<unknown>('POST', `/api/evals/${encodeURIComponent(id)}/run`, { repeats }),
  projects: () => call<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: string) => call<ProjectDetail>('GET', `/api/projects/${id}`),
  create: (input: { name: string; idea: string; autonomy: Autonomy; demo: boolean; skipMarket?: boolean }) => call<Project>('POST', '/api/projects', input),
  setAutonomy: (id: string, autonomy: Autonomy) => call<Project>('PATCH', `/api/projects/${id}`, { autonomy }),
  answers: (id: string, answers: Record<string, string>, finish = false) => call<Project>('POST', `/api/projects/${id}/answers`, { answers, finish }),
  publish: (id: string, repo: string) => call<Project>('POST', `/api/projects/${id}/publish`, { repo }),
  publishCheck: (id: string) => call<Project>('POST', `/api/projects/${id}/publish/check`, {}),
  publishFix: (id: string) => call<Project>('POST', `/api/projects/${id}/publish/fix`, {}),
  publishDismiss: (id: string) => call<Project>('POST', `/api/projects/${id}/publish/dismiss`, {}),
  editLesson: (id: string, lesson: string, action: 'remove' | 'promote') => call<Project>('POST', `/api/projects/${id}/lessons/${lesson}`, { action }),
  globalLessons: () => call<{ id: string; text: string; from: string }[]>('GET', '/api/lessons'),
  removeGlobalLesson: (lesson: string) => call<{ id: string; text: string; from: string }[]>('POST', `/api/lessons/${lesson}/remove`, {}),
  askAdvisor: (id: string, message: string, council = false) => call<Project>('POST', `/api/projects/${id}/advisor`, { message, council }),
  explainBlock: (id: string) => call<Project>('POST', `/api/projects/${id}/blocked/explain`, {}),
  actOnAdvice: (id: string, messageId: string, option: number) => call<Project>('POST', `/api/projects/${id}/advisor/act`, { messageId, option }),
  drawVisuals: (id: string) => call<Project>('POST', `/api/projects/${id}/visuals`, {}),
  explainGate: (id: string) => call<Project>('POST', `/api/projects/${id}/gate/explain`, {}),
  gate: (id: string, decision: 'approve' | 'changes', feedback: string, selected?: string[], choices?: Record<string, IdeaDecision>, more?: { features?: string[]; better?: string[] }) => call<Project>('POST', `/api/projects/${id}/gate`, { decision, feedback, selected, choices, more }),
  retry: (id: string, note = '', rewriteTests = false) => call<Project>('POST', `/api/projects/${id}/retry`, { note, rewriteTests }),
  artifact: (id: string, path: string) => call<{ path: string; content: string }>('GET', `/api/projects/${id}/artifact?path=${encodeURIComponent(path)}`),
  guidelines: () => call<GuidelineEntry[]>('GET', '/api/guidelines'),
  guideline: (kind: string, name: string) => call<Guideline>('GET', `/api/guidelines/${kind}/${name}`),
  saveGuideline: (kind: string, name: string, text: string) => call<Guideline>('PUT', `/api/guidelines/${kind}/${name}`, { text }),
  resetGuideline: (kind: string, name: string) => call<Guideline>('POST', `/api/guidelines/${kind}/${name}/reset`, {}),
  addRequest: (id: string, kind: 'fault' | 'new', text: string) => call<Project>('POST', `/api/projects/${id}/requests`, { kind, text }),
  editRequest: (id: string, request: string, action: 'remove' | 'up' | 'down') => call<Project>('POST', `/api/projects/${id}/requests/${request}`, { action }),
  answerSide: (id: string, item: string, input: { answer?: string; pick?: number; skip?: boolean }) => call<Project>('POST', `/api/projects/${id}/side/${item}`, input),
  suggestSide: (id: string, item: string) => call<Project>('POST', `/api/projects/${id}/side/${item}/suggest`, {}),
  checking: (id: string) => call<{ checking: { name: string; step: number; of: number; startedAt: string } | null }>('GET', `/api/projects/${id}/checking`),
  checkBrowserTool: () => call<{ ok: boolean; message: string }>('POST', '/api/tools/browser/check', {}),
  openTestingBrowser: () => call<{ ok: boolean }>('POST', '/api/tools/browser/open', {}),
  setChangeHosts: (id: string, hosts: string[]) => call<Project>('POST', `/api/projects/${id}/change-hosts`, { hosts }),
  runDiary: (id: string, runId: string) => call<{ diary: DiaryLine[]; shots: string[] }>('GET', `/api/projects/${id}/runs/${runId}/diary`),
  runLog: (id: string, runId: string) => call<{ log: string }>('GET', `/api/projects/${id}/runs/${runId}/log`),
  answerApproval: (id: string, approval: string, decision: 'once' | 'project' | 'no', note = '') => call<Project>('POST', `/api/projects/${id}/approvals/${approval}`, { decision, note }),
  keys: (id: string) => call<KeyView>('GET', `/api/projects/${id}/keys`),
  storeKey: (id: string, name: string, value: string) => call<KeyView>('PUT', `/api/projects/${id}/keys/${encodeURIComponent(name)}`, { value }),
  removeKey: (id: string, name: string) => call<KeyView>('POST', `/api/projects/${id}/keys/${encodeURIComponent(name)}/remove`, {}),
  editReal: (id: string, edit: RealEditInput) => call<Project>('POST', `/api/projects/${id}/real`, edit),
  runReal: (id: string, kind: 'list' | 'look' | 'live') => call<Project>('POST', `/api/projects/${id}/real/run`, { kind }),
  browserOn: () => call<Settings>('POST', '/api/tools/browser/on', {}),
};

type Listener = (event: ServerEvent) => void;
const listeners = new Set<Listener>();
let source: EventSource | undefined;

/** Subscribe to live server events. One shared connection for the whole page. */
export function onServerEvent(listener: Listener): () => void {
  listeners.add(listener);
  if (!source) {
    source = new EventSource('/api/events');
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data as string) as ServerEvent;
      for (const l of listeners) l(event);
    };
  }
  return () => listeners.delete(listener);
}
