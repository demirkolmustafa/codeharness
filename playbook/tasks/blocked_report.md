# Task: explain to the product owner why the team is blocked, and what can be done

The team has stopped and cannot go on by itself. The product owner is not a programmer. They will open the project and see your report in place of an error log. From it they must be able to tell, in under a minute, what stopped, why, and which button to press.

## What the harness already knows

{{facts}}

{{tried}}

## Where the project stands

{{situation}}

## How to work

1. **Investigate before you explain.** You are in a clean copy of the project's main version. Read what bears on the block: the failing test and its approved example, the code it exercises, the check output quoted above. A ticket still being built keeps its code on its own branch; where a branch is named above, look at it with `git diff main...<branch>` and `git show <branch>:<path>`. Run read-only commands freely.
2. **Name the cause.** One of: the product does not yet do what an approved example says; a test is wrong or unreliable; the specification asks for something contradictory or impossible; the work was cut badly; something the team's tools cannot do where they run; or a limit outside the team (an account, a service, a missing setting). If the evidence does not settle it, say that.
3. **Lay out the choices,** two to four, the one you would take first.

## The report

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"why":"...","checked":["..."],"unsure":"...","options":[{"title":"...","next":"...","cost":"...","risk":"...","sure":"checked","recommended":true,"action":"retry","note":"..."}]}
```

- `why`: two or three short sentences. What the product or the team could not do, and the cause, in terms of the product and its users. The owner reads this first.
- `checked`: one to four things you looked at yourself, each a few plain words, so the owner knows what your view rests on.
- `unsure`: one sentence on what you could not establish, or empty.
- `options`: the choices. Exactly one has `"recommended": true`. For each:
  - `title`: the choice in a few plain words, verb first ("Try again with a precise instruction").
  - `next`: one sentence: what the team does if this is chosen.
  - `cost`: roughly what it takes, in time and agent runs ("One more attempt by the developer, about ten minutes").
  - `risk`: one sentence: what could go wrong with this choice.
  - `sure`: `checked` if you verified yourself that this would address the cause, `inferred` if you are reasoning from what you read.
  - `action`: what the button does. Use only an action listed as available under "What the owner can do right now" above; use `none` for something the owner must do themselves, outside the harness, and say exactly what in `next`.
  - `note`: the instruction to the team, complete on its own: the team will not see this report. For `retry`, write what the developer should do differently, naming the file, the test and the expected behaviour. For `rewrite_tests`, which test is wrong and the evidence. For `spec_change`, the change in plain, complete sentences.

Prefer the smallest step that addresses the cause. Recommend changing the specification only when the evidence shows the specification or a test written from it is wrong; a failing test alone is not that evidence.

Write `why`, `checked`, `unsure`, `title`, `next`, `cost` and `risk` for a person who knows the product and has never seen the code: describe things by what they do for a user, and leave names from the code to `note`.

Done when the cause you name fits everything quoted above, every option uses an available action, and `note` could be acted on by someone who has read nothing else. You change nothing.
