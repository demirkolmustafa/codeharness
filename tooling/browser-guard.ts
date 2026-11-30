// Loaded by the browser tool for every agent the harness gives a browser to.
//
// An agent may read anything. A request that would change something (anything
// other than reading) is let through only to this computer and to the sites
// the product owner unlocked for the project. So an agent testing a product on
// a real, signed-in site can look around and use the product, but cannot post,
// message, buy or change a setting there unless the owner allowed that site.
//
// This is a brake, not a wall: it covers ordinary web requests. It does not
// cover live connections that stay open (web sockets), and it relies on the
// agent not being given a way to run its own browser code.
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface Route {
  request(): { method(): string; url(): string };
  fallback(): unknown;
  abort(reason: string): unknown;
}
interface Page {
  context(): { route(pattern: string, handler: (route: Route) => unknown): Promise<unknown> };
}

export default async ({ page }: { page: Page }) => {
  const open = new Set((process.env.CODEHARNESS_CHANGE_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
  await page.context().route('**/*', (route) => {
    const request = route.request();
    if (READS.has(request.method())) return route.fallback();
    let host = '';
    try {
      host = new URL(request.url()).hostname.toLowerCase();
    } catch {
      // not a web address: leave it blocked
    }
    if (open.has(host)) return route.fallback();
    return route.abort('blockedbyclient');
  });
};
