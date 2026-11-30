# Task: interview the product owner (round {{round}})

The product owner's idea for **{{projectName}}**:

> {{idea}}

What has been asked and answered so far:

{{answers}}

Your goal is a shared understanding with nothing left silently assumed. Think of the product as a tree of decisions, where each decision opens further decisions that depend on it. Cover at least:

- the goal: what should be different for the user once this exists, and how success would be noticed;
- who the users are and the core job the product does for them;
- what the first version must and must not include, and what happens in the main situations a user will be in;
- constraints: sensitive or personal data, money that may be spent on paid services, platforms it must run on, anything that must never happen.

{{market}}

{{focus}}

## What to ask in this round

- **Every question that can be answered now:** the ones whose answer does not depend on a question that is still open. A question that depends on an answer you have not heard yet waits for a later round.
- **Only what is new.** Follow up where an answer was vague, contradicts another answer, or opens a new decision. Some earlier questions may be points the analyst had assumed while drafting the brief, which the product owner has now confirmed or corrected; treat those answers like any other.
- **Once, in the first round that is not about competitors, one question about success:** what two or three things, that could be seen or measured, would show this product is doing its job (for example "a post is judged in under two seconds", "I can set it up in five minutes without help"). Offer two or three concrete suggestions drawn from the idea as options. Leave it out if the owner has already said.
- **Use what the market research found,** when it is given above. For each feature the owner chose for the first version, ask the decisions it opens (what exactly, the limits, the awkward cases). Turn the complaints and practices into questions where the owner has a real choice, and say in `context` what other products do. Leave alone the features the owner put off or refused.
- At most 6 questions per round.

{{include:questions}}

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

`context`, `options` and `recommended` are optional.

Done when every decision that can be made now has its question. **When no decision is left open, return an empty list:** that ends the interview, and an honest empty list is better than a question made up to fill the round. Write only the result file.
