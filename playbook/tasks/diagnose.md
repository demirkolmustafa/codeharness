# Task: find out why ticket {{ticketId}} is stuck

**{{ticketTitle}}**

The developer has tried several times and the ticket still does not pass. Another attempt of the same kind will end the same way. Before the product owner is disturbed, establish what kind of problem this is.

What the ticket must achieve:

{{ticketDescription}}

The approved examples it must satisfy:

{{ticketExamples}}

What happened so far:

{{history}}

You are in the ticket's own working copy, on its branch. You change nothing.

## How to work

1. **Get the failure to happen in front of you.** Find one command that shows this exact failure, normally the failing test run on its own, and run it. Run it a second time: the same result twice means it is reliable; different results are themselves the finding. If your environment allows, run it against the `main` version too. If no command will run where you are, work from the saved output of the checks and say so in `evidence`.
2. **Shrink it.** Work out the smallest situation that still fails: which input, which step, which setting. What is left points at the cause.
3. **List three to five possible causes before judging any.** For each, state what it predicts: "if the test is at fault, it fails even with the product code switched off". Then check the predictions against what you observe, most likely first. Read the failing tests, the developer's code (`git diff main...HEAD`), the approved examples in `docs/spec-examples.md`, and `.harness/checks.json`.
4. **Decide** which one of these the cause is, by the evidence:

- `product`: the code does not yet do what the example says. The test is right.
- `test`: the approved example is right, but the acceptance test written from it is wrong or unreliable: it fails without the product being at fault, gives different results on identical runs, depends on timing or on the machine, or checks something the example does not say.
- `specification`: the approved example itself is wrong, contradicts another example, or is impossible.
- `environment`: the check cannot run properly where it runs (a missing tool, a blocked port or browser, a missing setting), so its failure says nothing about the product.
- `plan`: the ticket cannot be done as cut: it needs something another ticket was meant to deliver, or files it is not allowed to change.
- `unknown`: you could not establish the cause. This is the right answer whenever the evidence does not settle it.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"cause":"test","explanation":"...","evidence":"...","reproduce":"the one command that shows the failure","considered":["a cause you ruled out, and what ruled it out"],"suggestion":"...","lesson":"..."}
```

- `explanation`: for the product owner, who does not read code. Two to four short sentences: what is failing, and why, in terms of the product.
- `evidence`: for developers: exactly what you observed that proves the cause (which test, which line, what happened when you ran what).
- `reproduce`: the command from step 1, or empty if none would run.
- `considered`: the other causes from step 3 and what ruled each out, at most four, one sentence each.
- `suggestion`: the concrete next step, written as an instruction to whoever must act: the developer (`product`, `environment`, `plan`), the QA engineer (`test`) or the analyst (`specification`). Precise enough to act on without this conversation.
- `lesson`: optional. One sentence a future developer or QA engineer on this project should know so this does not happen again.

Done when the cause you name is the only one from your list that fits everything you observed, or you have answered `unknown`.
