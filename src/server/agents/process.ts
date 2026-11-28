import { spawn } from 'node:child_process';

export interface ProcessOptions {
  cwd: string;
  stdin?: string;
  timeoutMs: number;
  onOutput?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
  /** How much output to keep. The default suits logs; raise it for commands that print data. */
  maxCapture?: number;
}

export interface ProcessResult {
  exitCode: number;
  timedOut: boolean;
  output: string;
}

const MAX_CAPTURE = 200_000;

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
    });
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
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, opts.timeoutMs);
    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(err.code === 'ENOENT' ? new Error(`Command not found: ${command}. Is it installed and on your PATH?`) : err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, timedOut, output });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(opts.stdin ?? '');
  });
}
