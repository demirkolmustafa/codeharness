import { startPullRequestWatcher } from './engine/publish.ts';
import { startNotifier } from './notify/notifier.ts';
import { listProjects } from './core/store.ts';
import { recoverInterrupted } from './engine/orchestrator.ts';
import { stopAll } from './agents/process.ts';
import { buildApp } from './http/app.ts';

const port = Number(process.env.PORT ?? 4317);

await recoverInterrupted(listProjects());
const app = await buildApp({ port });

// Bound to 127.0.0.1 on purpose: the harness can run commands on this
// computer, so it must never be reachable from the network without
// authentication in front of it.
await app.listen({ host: '127.0.0.1', port });
startNotifier();
startPullRequestWatcher();
console.log(`\n  CodeHarness is running.  Open  http://localhost:${port}\n`);

// Agents run in their own process groups, so stopping the harness does not stop
// them by itself. Stop them here, so that stopping the harness stops the spending.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopAll();
    process.exit(0);
  });
}
