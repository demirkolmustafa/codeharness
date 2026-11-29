import type { AgentId } from '../../shared/types.ts';

// Agents and test commands start with a copy of the harness's environment.
// That environment usually holds credentials that have nothing to do with the
// job: cloud accounts, source-hosting tokens, the SSH agent, database
// addresses. They are withheld, so that using them takes a deliberate step by
// the owner (adding the variable to an account profile or to the pass-through
// list), not an agent's initiative.
//
// This is not a sandbox. It removes credentials from the environment; it does
// not stop a program reading files in the home folder.

const INFRASTRUCTURE =
  /^(AWS_|AZURE_|ARM_|GCP_|GCLOUD_|CLOUDSDK_|GOOGLE_APPLICATION_CREDENTIALS$|GH_|GITHUB_|GITLAB_|BITBUCKET_|NPM_TOKEN$|NODE_AUTH_TOKEN$|PYPI_|TWINE_|CARGO_REGISTRY_TOKEN$|DOCKER_|KUBECONFIG$|KUBE_|SSH_AUTH_SOCK$|SSH_AGENT_PID$|HEROKU_|VERCEL_|NETLIFY_|CLOUDFLARE_|DIGITALOCEAN_|FLY_|RAILWAY_|RENDER_|STRIPE_|TWILIO_|SENDGRID_|SLACK_|SENTRY_AUTH|PGPASSWORD$|MYSQL_PWD$|REDIS_URL$)|DATABASE_URL$/i;
const LOOKS_SECRET = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY|API_KEY|ACCESS_KEY)/i;

/** What each tool legitimately signs in with, when it is set up that way. */
function needed(agent: AgentId, env: NodeJS.ProcessEnv): RegExp | undefined {
  if (agent === 'gemini') return /^(GOOGLE_|GEMINI_|GCLOUD_|CLOUDSDK_)/i;
  if (agent === 'claude' && env.CLAUDE_CODE_USE_BEDROCK) return /^AWS_/i;
  if (agent === 'claude' && env.CLAUDE_CODE_USE_VERTEX) return /^(GOOGLE_|GCLOUD_|CLOUDSDK_|CLOUD_ML_)/i;
  return undefined;
}

export interface Shielded {
  env: NodeJS.ProcessEnv;
  withheld: string[];
}

function filter(env: NodeJS.ProcessEnv, drop: (name: string) => boolean, keep: string[]): Shielded {
  const kept = new Set(keep.map((k) => k.toUpperCase()));
  const out: NodeJS.ProcessEnv = {};
  const withheld: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (!kept.has(name.toUpperCase()) && drop(name)) withheld.push(name);
    else out[name] = value;
  }
  return { env: out, withheld: withheld.sort() };
}

/**
 * A key that happens to be set in the terminal makes Claude Code bill that key
 * per use instead of using the subscription it is signed in with. So it is not
 * handed on by accident, whether or not the other shielding is on. To use a key
 * on purpose, put it in an account profile or in the pass-through list.
 */
const BILLING: Partial<Record<AgentId, RegExp>> = { claude: /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN)$/ };

/** Environment for an agent tool: everything except infrastructure credentials it has no use for. */
export function agentEnv(agent: AgentId, env: NodeJS.ProcessEnv, enabled: boolean, keep: string[] = []): Shielded {
  const billing = BILLING[agent];
  const allow = needed(agent, env);
  return filter(env, (name) => !!billing?.test(name) || (enabled && INFRASTRUCTURE.test(name) && !allow?.test(name)), keep);
}

/** Environment for a project's own test commands: no credentials of any kind, including the AI providers' keys. */
export function checkEnv(env: NodeJS.ProcessEnv, enabled: boolean, keep: string[] = []): Shielded {
  if (!enabled) return { env: { ...env }, withheld: [] };
  return filter(env, (name) => INFRASTRUCTURE.test(name) || LOOKS_SECRET.test(name), keep);
}
