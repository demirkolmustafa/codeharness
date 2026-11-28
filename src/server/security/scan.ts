import fs from 'node:fs';
import path from 'node:path';
import type { SecurityFinding } from '../../shared/types.ts';
import { runProcess } from '../agents/process.ts';
import { trackedFiles } from '../engine/git.ts';

export interface ScanResult {
  findings: SecurityFinding[];
  /** What was and was not checked, stated explicitly. */
  notes: string[];
}

const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'Private key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'API key (sk- prefix)', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  {
    name: 'Hard-coded credential',
    re: /(?:api[_-]?key|secret|token|passwd|password)["']?\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{16,}["']/i,
  },
];

const SKIP = /(^|\/)(node_modules|dist|build|\.git)\/|(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.(png|jpe?g|gif|ico|pdf|woff2?|zip)$/i;

export async function scanSecrets(cwd: string): Promise<SecurityFinding[]> {
  const findings: SecurityFinding[] = [];
  for (const rel of await trackedFiles(cwd)) {
    if (SKIP.test(rel)) continue;
    const base = path.basename(rel);
    if (base === '.env' || (base.startsWith('.env.') && !/example|sample|template/i.test(base))) {
      findings.push({ severity: 'high', title: 'Environment file is committed to git', file: rel, recommendation: 'Remove it from git and add it to .gitignore.', source: 'scanner' });
      continue;
    }
    let text: string;
    try {
      const stat = fs.statSync(path.join(cwd, rel));
      if (stat.size > 1_000_000) continue;
      text = fs.readFileSync(path.join(cwd, rel), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    for (let n = 0; n < lines.length; n++) {
      for (const p of SECRET_PATTERNS) {
        if (p.re.test(lines[n]!)) {
          // The matched text is deliberately not copied into the finding.
          findings.push({ severity: 'high', title: `${p.name} appears in the code`, file: `${rel}:${n + 1}`, recommendation: 'Remove it, rotate the credential, and load it from an environment variable.', source: 'scanner' });
        }
      }
    }
  }
  return findings;
}

async function auditNpm(cwd: string): Promise<ScanResult> {
  try {
    const res = await runProcess('npm', ['audit', '--json'], { cwd, timeoutMs: 120_000 });
    const counts = (JSON.parse(res.output) as { metadata?: { vulnerabilities?: Record<string, number> } }).metadata?.vulnerabilities;
    if (!counts) return { findings: [], notes: ['npm audit ran but its output could not be interpreted; dependencies were NOT verified.'] };
    const findings: SecurityFinding[] = [];
    for (const [level, severity] of [['critical', 'critical'], ['high', 'high'], ['moderate', 'medium'], ['low', 'low']] as const) {
      const n = counts[level] ?? 0;
      if (n > 0) findings.push({ severity, title: `${n} ${level}-severity vulnerable npm dependenc${n === 1 ? 'y' : 'ies'}`, file: 'package-lock.json', recommendation: 'Run `npm audit` for details and update the affected packages.', source: 'scanner' });
    }
    return { findings, notes: ['Dependencies checked with npm audit.'] };
  } catch {
    return { findings: [], notes: ['npm audit could not run (offline?); dependencies were NOT verified.'] };
  }
}

export async function runScanners(cwd: string): Promise<ScanResult> {
  const findings = await scanSecrets(cwd);
  const notes = ['Tracked files scanned for committed secrets with built-in patterns (this catches common formats, not every secret).'];
  if (fs.existsSync(path.join(cwd, 'package-lock.json'))) {
    const npm = await auditNpm(cwd);
    findings.push(...npm.findings);
    notes.push(...npm.notes);
  } else if (fs.existsSync(path.join(cwd, 'package.json'))) {
    notes.push('package.json has no lock file, so npm dependencies were NOT audited.');
  } else {
    notes.push('No automated dependency audit exists in the harness for this stack yet; dependencies were NOT verified by a scanner.');
  }
  return { findings, notes };
}
