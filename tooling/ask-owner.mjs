// The "ask the owner" tool, handed to an agent together with its browser.
//
// A coding tool starts this file as a small tool server (the Model Context
// Protocol over standard input and output: one JSON message per line). It
// offers the agent two actions: ask the product owner for permission to change
// something on a real site, and keep waiting for the answer. The asking and
// the answer go through the harness, which shows the owner a card. Nothing
// here decides anything: the guard on the agent's browser enforces the answer.
//
// A person needs minutes, and a coding tool does not let one call run that
// long (Claude Code moves a call to the background after two minutes, and the
// agent then loses the answer). So one call waits well under a minute, hands
// back "still waiting", and the agent calls again.
//
// Plain JavaScript on purpose, so that it starts with nothing but Node.
import fs from 'node:fs';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const harness = process.env.CODEHARNESS_URL ?? '';
const run = process.env.CODEHARNESS_RUN ?? '';
const token = process.env.CODEHARNESS_TOKEN ?? '';
/** How long to wait for the owner altogether, and how long one call may take before it hands back "still waiting". */
const totalMs = Math.max(1000, Number(process.env.CODEHARNESS_WAIT_MS) || 600_000);
const callMs = Math.max(1000, Number(process.env.CODEHARNESS_CALL_MS) || 40_000);

const asked = new Map(); // question id -> when it was asked

async function call(action, body) {
  const res = await fetch(`${harness}/api/internal/runs/${run}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-codeharness-run': token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(70_000),
  });
  if (!res.ok) throw new Error(`the harness answered ${res.status}`);
  return res.json();
}

const minutes = (ms) => Math.max(1, Math.round(ms / 60_000));
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The owner's answer, in words that tell the agent exactly what it may do now. */
export function wording(answer, site) {
  // An answer without an id was given by the harness itself, at once, without the owner.
  const adds = answer.note ? (answer.id ? ` The owner adds: ${answer.note}` : ` ${answer.note}`) : '';
  if (answer.again) return `NOT ASKED.${adds} Ask again.`;
  switch (answer.status) {
    case 'once':
      if (answer.until && new Date(answer.until).getTime() <= Date.now()) return `TOO LATE. The product owner allowed this until ${clock(answer.until)}, and that time has passed. Do not do it now. If your task still needs it, ask again with ask_permission.`;
      return `ALLOWED by the product owner, on ${site} only, until ${clock(answer.until)} (about ${minutes(new Date(answer.until).getTime() - Date.now())} minutes from now). Do what you asked for and nothing more, then carry on with your task.${adds}`;
    case 'project':
      return answer.note && !answer.id ? `ALLOWED.${adds}` : `ALLOWED. The product owner has unlocked ${site} for this project: you may change things there without asking again. Change only what your task needs.${adds}`;
    case 'no':
      return `DECLINED.${answer.id ? ' The product owner said no.' : ''}${adds} Do not do it, and do not look for another way to do it. Carry on with what you can do without it, and say in your report that this step was declined.`;
    case 'missed':
      return `NO ANSWER. The product owner did not answer in time. Do not do it. Carry on with what you can do without it, and say in your report that this step could not be tried because nobody was there to allow it.`;
    default:
      return `STILL WAITING for the product owner${answer.waitsUntil ? `, who has until ${clock(answer.waitsUntil)} to answer` : ''}. Call keep_waiting with the id "${answer.id}" now, and again each time you get this message, until the answer is ALLOWED, DECLINED or NO ANSWER. Do not do the step meanwhile, and do not stop waiting yourself.`;
  }
}

/** The calls that are waiting right now: the coding tool's own number for the call -> the question it waits on. */
const inFlight = new Map();

/** Wait for the answer to one question: as long as one call may take, and never past the overall limit. */
async function settle(id, site, request) {
  const since = asked.get(id) ?? Date.now();
  const callEnds = Date.now() + callMs;
  let waitsUntil;
  if (request !== undefined) inFlight.set(request, id);
  try {
    for (;;) {
      const left = Math.min(callEnds, since + totalMs) - Date.now();
      if (left <= 0) break;
      const answer = await call('wait', { id, ms: Math.min(left, 45_000) });
      if (answer.status !== 'pending') return wording(answer, site);
      waitsUntil = answer.waitsUntil;
    }
    if (Date.now() >= since + totalMs) return wording(await call('give-up', { id }), site);
    return wording({ status: 'pending', id, waitsUntil }, site);
  } finally {
    if (request !== undefined) inFlight.delete(request);
  }
}

const sites = new Map(); // question id -> site, for the wording of a later answer

export async function askPermission(args, request) {
  const named = String(args?.site ?? '').trim();
  const first = await call('ask', { site: named, action: String(args?.action ?? ''), why: String(args?.why ?? '') });
  const site = first.site ?? named; // the name as the harness understood it, which is what the owner is shown and what is opened
  if (first.status !== 'pending' || !first.id) return wording(first, site);
  if (!asked.has(first.id)) asked.set(first.id, Date.now());
  sites.set(first.id, site);
  return settle(first.id, site, request);
}

export async function keepWaiting(args, request) {
  const id = String(args?.id ?? '');
  return settle(id, sites.get(id) ?? 'that site', request);
}

/** The coding tool called off a call that was waiting: the question is closed, so that no card is left that answers into nothing. */
export async function calledOff(request) {
  const id = inFlight.get(request);
  if (id === undefined) return;
  await call('give-up', { id, stopped: true }).catch(() => undefined);
}

const TOOLS = [
  {
    name: 'ask_permission',
    description:
      'Ask the product owner to let you change something on a real site: post, send, save, delete, sign up, buy. The owner sees your request on their screen and answers; this call waits for them. A person may need a few minutes: if the call comes back with "STILL WAITING", call keep_waiting at once, and again until you have an answer. Reading pages and clicking around never needs permission. Changing things on this computer never needs permission. Ask once per step, immediately before you do it.',
    inputSchema: {
      type: 'object',
      properties: {
        site: { type: 'string', description: 'The name of the site as it stands in the address bar, such as example.com. Nothing else: no description, no address parts around it.' },
        action: { type: 'string', description: 'Exactly what you will do there, in one plain sentence that a person who is not technical can judge. Name the button you will press and what will be visible to other people afterwards.' },
        why: { type: 'string', description: 'Why your task needs it, in one plain sentence.' },
      },
      required: ['site', 'action', 'why'],
    },
  },
  {
    name: 'keep_waiting',
    description: 'Go on waiting for the answer to a permission you already asked for. Call it whenever ask_permission or keep_waiting came back with "STILL WAITING", as often as that happens. It ends by itself with ALLOWED, DECLINED or NO ANSWER.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The id given in the "STILL WAITING" answer.' } }, required: ['id'] },
  },
];

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], isError });

async function handle(message) {
  if (message.id === undefined) {
    // A notification: nothing to answer. One of them matters: a waiting call was called off.
    if (message.method === 'notifications/cancelled' && message.params?.requestId !== undefined) await calledOff(message.params.requestId);
    return;
  }
  const reply = (result) => send({ jsonrpc: '2.0', id: message.id, result });
  switch (message.method) {
    case 'initialize':
      return reply({ protocolVersion: message.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'codeharness-owner', version: '1' } });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = message.params?.name;
      try {
        if (name === 'ask_permission') return reply(text(await askPermission(message.params?.arguments, message.id)));
        if (name === 'keep_waiting') return reply(text(await keepWaiting(message.params?.arguments, message.id)));
        return reply(text(`There is no action called ${name}.`, true));
      } catch (err) {
        // If the owner cannot be asked, the answer is no.
        return reply(text(`The product owner could not be asked (${err instanceof Error ? err.message : String(err)}). Treat this as DECLINED: do not do the step, and say in your report that it could not be tried.`, true));
      }
    }
    default:
      return send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Unknown method ${message.method}` } });
  }
}

// Started as a program (not loaded by a test): answer messages until the input closes.
const startedDirectly = (() => { try { return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; } })();
if (startedDirectly) {
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    void handle(message);
  });
  lines.on('close', () => process.exit(0));
}
