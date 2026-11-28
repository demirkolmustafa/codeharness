import { listProjects } from './core/store.ts';
import { recoverInterrupted } from './engine/orchestrator.ts';
import { buildApp } from './http/app.ts';

const port = Number(process.env.PORT ?? 4317);

recoverInterrupted(listProjects());
const app = await buildApp({ port });

// Bound to 127.0.0.1 on purpose: the harness can run commands on this
// computer, so it must never be reachable from the network without
// authentication in front of it.
await app.listen({ host: '127.0.0.1', port });
console.log(`\n  CodeHarness is running.  Open  http://localhost:${port}\n`);
