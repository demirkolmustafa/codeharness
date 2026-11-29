# Task: find out why ticket {{ticketId}} is stuck

**{{ticketTitle}}**

The developer has tried several times and the ticket still does not pass. Trying again the same way will not help. Before the product owner is disturbed, find out what kind of problem this is.

What the ticket must achieve:

{{ticketDescription}}

The approved examples it must satisfy:

{{ticketExamples}}

What happened so far:

{{history}}

You are in the ticket's own working copy, on its branch. Investigate before you conclude: read the failing tests, the code the developer wrote (`git diff main...HEAD`), the approved examples in `docs/spec-examples.md`, and `.harness/checks.json`. Run the failing check yourself if your environment allows it, and if you can, run it against the main version too. Change nothing.

Decide which one of these the cause is. Choose by evidence, not by what would be convenient:

- `product`: the code does not yet do what the example says. The test is right.
- `test`: the approved example is right, but the acceptance test written from it is wrong or unreliable: it fails without the product being at fault, gives different results on identical runs, depends on timing or on the machine, or checks something the example does not say.
- `specification`: the approved example itself is wrong, contradictory with another example, or impossible.
- `environment`: the check cannot run properly where it runs (a missing tool, a blocked port or browser, a missing setting), so its failure says nothing about the product.
- `plan`: the ticket cannot be done as cut: it needs something another ticket was meant to deliver, or files it is not allowed to change.
- `unknown`: you could not establish the cause. Say so rather than guess.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"cause":"test","explanation":"...","evidence":"...","suggestion":"...","lesson":"..."}
```

- `explanation`: for the product owner, who does not read code. Two to four short sentences: what is failing, and why, in terms of the product. No function names or file paths.
- `evidence`: for developers: exactly what you observed that proves the cause (which test, which line, what happened when you ran what).
- `suggestion`: the concrete next step, written as an instruction to whoever must act: the developer (`product`, `environment`, `plan`), the QA engineer (`test`) or the analyst (`specification`). Precise enough to act on without this conversation.
- `lesson`: optional. One sentence a future developer or QA engineer on this project should know so this does not happen again. Leave it empty if there is nothing general to learn.
