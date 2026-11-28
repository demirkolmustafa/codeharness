import { spawn, spawnSync } from 'node:child_process';

export interface ProcessOptions {
  cwd: string;
  stdin?: string;
  timeoutMs: number;
  onOutput?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
  /** Called with the process id as soon as the program has started. */
  onStart?: (pid: number) => void;
  /** How much output to keep. The default suits logs; raise it for commands that print data. */
  maxCapture?: number;
}

export interface ProcessResult {
  exitCode: number;
  timedOut: boolean;
  output: string;
}

const MAX_CAPTURE = 200_000;

// Programs this harness started and that have not finished.
const running = new Set<number>();

/** Stop a program and everything it started. Asks first, insists after five seconds. */
export function stopGroup(pid: number): void {
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(process.platform === 'win32' ? pid : -pid, sig);
    } catch {
      try { process.kill(pid, sig); } catch { /* already gone */ }
    }
  };
  signal('SIGTERM');
  setTimeout(() => signal('SIGKILL'), 5000).unref();
}

/** Stop every program this harness started. Called when the harness itself is told to stop. */
export function stopAll(): void {
  for (const pid of running) stopGroup(pid);
}

/** Is this process still alive, and is it still the program we think it is? Process ids get reused. */
export function isStillRunning(pid: number, commandHint: string): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const out = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout ?? '';
    return out.includes(commandHint);
  } catch {
    return false;
  }
}

/**
 * Run a program with an argument array. Never goes through a shell, so
 * nothing in the arguments can be interpreted as a shell command.
 */
export function runProcess(command: string, args: string[], opts: ProcessOptions): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so that it and anything it started can be stopped together.
      detached: process.platform !== 'win32',
    });
    if (child.pid) {
      running.add(child.pid);
      opts.onStart?.(child.pid);
    }
    let output = '';
    let timedOut = false;
    const collect = (buf: Buffer) => {
      const text = buf.toString('utf8');
      if (output.length < (opts.maxCapture ?? MAX_CAPTURE)) output += text;
      opts.onOutput?.(text);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) stopGroup(child.pid);
    }, opts.timeoutMs);
    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(err.code === 'ENOENT' ? new Error(`Command not found: ${command}. Is it installed and on your PATH?`) : err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (child.pid) running.delete(child.pid);
      resolve({ exitCode: code ?? 1, timedOut, output });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(opts.stdin ?? '');
  });
}
