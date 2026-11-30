/**
 * Take anything that looks like a secret out of text an agent wrote, before it
 * is stored or shown to another agent. It errs on the side of removing: a long
 * random-looking string is replaced even if it was harmless.
 */
const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, // provider keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack tokens
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key ids
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, // Telegram bot tokens
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, // signed tokens
  /\b[A-Za-z0-9+/_-]{40,}={0,2}/g, // anything long and random-looking
];
/** `password: hunter2`, `API_KEY=abc`, `token "abc"`: the value goes, the name stays so the note still makes sense. */
const NAMED = /\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*)(\s*[:=]\s*|\s+is\s+)(["'`]?)([^\s"'`,;]{4,})\3/gi;

export function redact(text: string): string {
  let out = text.replace(NAMED, (_m, name: string, sep: string) => `${name}${sep}<REDACTED>`);
  for (const p of PATTERNS) out = out.replace(p, '<REDACTED>');
  return out;
}
