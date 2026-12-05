// Where the harness itself listens. Its own tools (the guard on an agent's
// browser, the "ask the owner" tool) talk to it there, and an agent's browser
// is kept away from it.
let port = Number(process.env.PORT ?? 4317);

export const setSelfPort = (value: number): void => { port = value; };
export const selfUrl = (): string => `http://127.0.0.1:${port}`;

/**
 * While the harness itself is being developed (`npm run dev`), its pages are
 * also served from port 5173. Only then is that port closed to an agent's
 * browser: at any other time a product under test may well be running there.
 */
const developing = process.env.npm_lifecycle_event === 'dev';

/** Every way of writing the harness's own address. */
export const selfHosts = (): string[] => [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `0.0.0.0:${port}`, ...(developing ? ['127.0.0.1:5173', 'localhost:5173'] : [])];
