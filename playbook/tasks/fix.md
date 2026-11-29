# Task: continue ticket {{ticketId}}

**{{ticketTitle}}**

{{ticketDescription}}

The ticket is done when these approved examples hold (acceptance tests are in `acceptance/`):

{{ticketExamples}}

You may change only these paths:

{{ticketPaths}}

Earlier work on this ticket is already in the working directory, done in a session you have no memory of.

What to do next:

{{problem}}

## How to work

Steps 2 to 4 are for a failing check. When the task above is a reviewer's request, do step 1, make the requested change test-first, then go to step 5.

1. **Catch up.** Read `.harness/tmp/handoff.md`: what has changed, which checks ran and how they ended, and what was already tried. The full output of each check is in `.harness/tmp/checks/`; search those files for the failure you need. Then read the actual changes with `git diff main...HEAD`, and `AGENTS.md` if it exists.
2. **Make it fail in front of you.** Before changing any code, find one command that shows this exact failure and run it: normally the failing test on its own. This command is your loop. If it will not run where you work, use the saved check output as your evidence and say so in your final message.
3. **Shrink it.** Cut the failing case down, one piece at a time, to the smallest one that still fails. What remains points at the cause.
4. **Explain before you change.** Write down two or three possible causes, each with what it predicts ("if this is the cause, changing X makes the failure go away"). Test the most likely first, changing one thing at a time. If you add temporary output to see what happens, tag every line with `[DEBUG-{{ticketId}}]`.
5. **Fix the cause.** Then run your loop again and watch it pass, and run the commands in `.harness/checks.json`.
6. **Clean up.** Remove every `[DEBUG-{{ticketId}}]` line and any throwaway file. End your final message with one sentence naming the cause you found, so the next person learns from it.

Done when the command from step 2 passes, the project's checks you can run pass, and no temporary output remains. Tests and checks stay as strict as they were. If this ticket is a refactoring, the product's behaviour is exactly what it was before the ticket started.

**A check that will not run where you are working is expected, and you carry on.** Your environment may forbid opening a network port, starting a browser or reaching the internet. The harness runs every check itself afterwards, outside your environment, and sends you the full output if anything fails. Running commands is the harness's job, never the product owner's.

{{include:escalation}}
