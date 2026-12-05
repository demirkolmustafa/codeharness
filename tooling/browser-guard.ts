// Loaded by the browser tool for every agent the harness gives a browser to.
//
// An agent may read anything. A request that would change something (anything
// other than reading) is let through only to this computer, to the sites the
// product owner unlocked for the project, and to a site the owner has just
// allowed for a few minutes because the agent asked. So an agent testing a
// product on a real, signed-in site can look around and use the product, but
// cannot post, message, buy or change a setting there unless the owner said so.
//
// The guard also writes down where the browser really went: which pages
// opened, what was stopped, and what was sent while a permission was open.
// That record is the harness's own evidence that the real site was visited.
// It does not rest on what the agent reports.
//
// The harness's own pages are closed to this browser altogether: that is where
// the owner gives permission, and an agent must not be able to press the button.
//
// This is a brake, not a wall: it covers ordinary web requests. It does not
// cover live connections that stay open (web sockets), and it relies on the
// agent not being given a way to run its own browser code.
import fs from 'node:fs';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface Request {
  method(): string;
  url(): string;
  resourceType?(): string;
  isNavigationRequest?(): boolean;
  frame?(): { parentFrame(): unknown } | null;
}
interface Route {
  request(): Request;
  fallback(): unknown;
  abort(reason: string): unknown;
}
interface Response {
  url(): string;
  status(): number;
  request(): Request;
}
interface Context {
  route(pattern: string, handler: (route: Route) => unknown): Promise<unknown>;
  on?(event: 'response', handler: (response: Response) => unknown): unknown;
}
interface Page {
  context(): Context;
}

const list = (value: string | undefined) => (value ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
/** A site name covers itself and everything under it: example.com covers www.example.com. */
const covers = (sites: string[], host: string) => sites.some((s) => host === s || host.endsWith(`.${s}`));

export default async ({ page }: { page: Page }) => {
  const context = page.context();
  // Once per browser, however many pages it opens.
  const marked = context as unknown as { codeharnessGuard?: boolean };
  if (marked.codeharnessGuard) return;
  marked.codeharnessGuard = true;

  const open = list(process.env.CODEHARNESS_CHANGE_HOSTS);
  const self = new Set(list(process.env.CODEHARNESS_SELF));
  const visits = process.env.CODEHARNESS_VISITS;
  const harness = process.env.CODEHARNESS_URL;
  const run = process.env.CODEHARNESS_RUN;
  const token = process.env.CODEHARNESS_TOKEN;

  const note = (entry: Record<string, unknown>) => {
    if (!visits) return;
    try {
      fs.appendFileSync(visits, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
    } catch {
      // the record is evidence, not a condition for browsing
    }
  };

  // Has the owner opened this site for this agent right now? The harness is asked. A "no" is remembered for a third of a
  // second: long enough that a page's background requests do not each ask, short enough that a permission the owner has
  // just given holds for the agent's very next step. A "yes" is never remembered: each change let through is asked for, and so written down.
  const answers = new Map<string, { allow: boolean; at: number }>();
  const allowedNow = async (host: string, method: string, path: string): Promise<boolean> => {
    if (!harness || !run || !token) return false;
    const known = answers.get(host);
    if (known && !known.allow && Date.now() - known.at < 300) return false;
    let allow = false;
    try {
      const res = await fetch(`${harness}/api/internal/runs/${run}/may-change`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-codeharness-run': token },
        body: JSON.stringify({ host, method, path }),
        signal: AbortSignal.timeout(3000),
      });
      allow = res.ok && ((await res.json()) as { allow?: boolean }).allow === true;
    } catch {
      allow = false; // if the harness cannot be asked, the answer is no
    }
    answers.set(host, { allow, at: Date.now() });
    return allow;
  };

  await context.route('**/*', async (route) => {
    const request = route.request();
    let url: URL | undefined;
    try {
      url = new URL(request.url());
    } catch {
      // not a web address: it stays blocked unless it only reads
    }
    const host = url?.hostname.toLowerCase() ?? '';
    if (url && self.has(url.host.toLowerCase())) return route.abort('blockedbyclient');
    if (READS.has(request.method())) return route.fallback();
    if (host && covers(open, host)) return route.fallback();
    const path = url?.pathname.slice(0, 200) ?? '';
    if (host && (await allowedNow(host, request.method(), path))) {
      note({ kind: 'change', host, method: request.method(), path });
      return route.fallback();
    }
    note({ kind: 'blocked', host, method: request.method(), type: request.resourceType?.() });
    return route.abort('blockedbyclient');
  });

  context.on?.('response', (response) => {
    try {
      const request = response.request();
      // Whole pages only: not the pictures, scripts and frames inside them.
      if (!request.isNavigationRequest?.() || request.frame?.()?.parentFrame()) return;
      const url = new URL(response.url());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      note({ kind: 'page', host: url.hostname.toLowerCase(), path: url.pathname.slice(0, 200), status: response.status() });
    } catch {
      // a response without a page behind it (a worker's, for example) is not a visit
    }
  });
};
