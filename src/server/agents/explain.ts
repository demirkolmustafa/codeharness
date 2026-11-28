// Turns a failed tool run's raw output into something a non-developer can act on.
// These match on wording seen in real error output; anything unrecognised is passed through untouched.

const CONFIG_HINT: Record<string, string> = {
  codex: "Codex's own setting is the `model` line in ~/.codex/config.toml.",
};

export function explainFailure(agent: string, output: string, modelUsed: string): string | undefined {
  const model = /model_not_found|model[^.\n]{0,80}(is not supported|not found|does not exist|not available)/i.test(output);
  if (model) {
    const named = /['"`]([\w.:\/-]{3,60})['"`]\s+model|model\s+['"`]([\w.:\/-]{3,60})['"`]/i.exec(output);
    const name = named?.[1] ?? named?.[2];
    const source = modelUsed
      ? `It is the model set for this account's role under Agents & settings. Change or clear the Model field there.`
      : `The harness did not ask for a specific model, so this is the tool's own default. Either type a model this account can use into the Model field of the role under Agents & settings, or change the tool's default. ${CONFIG_HINT[agent] ?? ''}`;
    return `This account cannot use the model${name ? ` "${name}"` : ''}. ${source} To see which models the account offers, open the tool in a terminal and use its model picker.`;
  }
  if (/not (logged|signed) in|please (log|sign) in|unauthorized|authentication (failed|required)|\b401\b|invalid api key/i.test(output)) {
    return 'This account is not signed in. Open the tool in a terminal (with the account\'s environment variable set, if it has one) and sign in, then try again.';
  }
  return undefined;
}
