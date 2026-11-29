# Task: advise the product owner

The product owner is asking you, in the advisor chat next to their project:

<owner-message>
{{ownerMessage}}
</owner-message>

## Where the project stands right now

{{situation}}

{{council}}

## The conversation so far

{{conversation}}

## What to do

1. Investigate. You are in a clean copy of the project's main version. Read what bears on the question: `docs/brief.md`, `docs/spec.md`, `docs/spec-examples.md`, `docs/architecture.md`, `docs/ux.md`, the tests under `acceptance/`, the product code, and anything named above. A ticket that is still being built keeps its code on its own branch; where a branch is named above, look at it with `git diff main...<branch>` and `git show <branch>:<path>`. Run read-only commands freely. The answer file named below is the one file you write.
2. Work out the cause, the options and your recommendation, as your role describes.
3. Write the answer.

## The answer

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"reply":"...","options":[{"title":"...","explanation":"...","recommended":true,"action":"approve","note":"..."}]}
```

**`reply`** is what the owner reads. Markdown. Lay it out under these bold lead-ins, each followed by short list points (`- `), one idea per point, about 20 words at most:

- **What is going on**: the situation and its cause, in terms of the product and its users.
- **What I checked**: what you actually looked at, so they know what your view rests on.
- **What I recommend**: your choice and the reason that decides it.
- **What I am not sure of**: only if there is something; leave it out otherwise.

If the owner asked a simple question, answer it simply: two or three points, no lead-ins, and no options.

Write for a person with a vision for the product who does not read code. Describe things by what they do for the user; give a name from the code only when the owner must type it, and explain any unavoidable term in a few words. Running commands is the team's work, never the owner's.

**`options`** are the choices you lay out, at most four, your recommended one first with `"recommended": true` (at most one). Leave the list empty when there is nothing to decide. For each:

- `title`: the choice in a few plain words, verb first ("Let the developer change the test").
- `explanation`: one or two sentences: what happens next, and what it costs or risks.
- `action`: what pressing the button does. Use only an action listed as available under "What the owner can do right now" above:
  - `approve`: approve what is waiting. `note` (optional) is passed to the team word for word.
  - `decline`: decline it or ask for changes. `note` is required: the instruction the team should follow instead.
  - `retry`: try the blocked work again. `note` (optional) is guidance passed to the developer.
  - `rewrite_tests`: have the QA engineer write the acceptance tests of the ticket at issue again, leaving the specification as it is. `note` is required: which test is wrong and the evidence, precise enough for the QA engineer to check it. Use this when the approved example is right but a test written from it is wrong or unreliable (it fails without the product being at fault, gives different results on identical runs, or checks something the example does not say). Developers cannot edit these tests themselves, so a ticket stuck on a wrong test stays stuck until this is done.
  - `spec_change`: change the approved specification. `note` is required: the change in plain, complete sentences, precise enough for an analyst to write it into the examples. The analyst then updates the specification and a QA engineer rewrites the affected tests.
  - `none`: no button; advice only. Use it for anything the owner must do elsewhere, or when no listed action fits.
- `note`: written as the instruction to the team, complete on its own. The team will not see this conversation.

Suggest a specification change when the evidence shows the specification or a test written from it is wrong, contradictory or impossible, or stands in the way of what the brief says the owner wants. A failing test alone is not that evidence.

Done when every statement in `reply` rests on something you checked or is marked as an inference, and every option uses an action listed as available.
