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

In this round, ask **every question that can be answered now**: the ones whose answer does not depend on another question that is still open. A question that depends on an answer you have not heard yet belongs to a later round. Some earlier questions may be points the analyst had assumed while drafting the brief, which the product owner has now confirmed or corrected; treat those answers like any other. Do not repeat anything already answered; do follow up where an answer was vague, contradicts another answer, or opens a new decision.

Rules:
- Ask only for decisions and preferences. The product owner is not technical: never ask them to choose technology, and never ask for a fact you could work out yourself.
- In the first round, one question must be about success: what two or three things, that could be seen or measured, would show this product is doing its job (for example "a post is judged in under two seconds", "I can set it up in five minutes without help"). Offer two or three concrete suggestions drawn from the idea as options. Skip it if the owner has already said.
- At most 6 questions per round.
- **When no decision is left open, return an empty list.** Do not invent questions to fill a round.

How to write each question, so a non-technical person can read it at a glance:

- `title`: three to six words naming the decision, like a heading. No question mark.
- `context`: only if needed, one or two short sentences of background: what they said earlier, or what the situation is. Leave it out when the question stands alone.
- `question`: the question itself in one plain sentence of at most 25 words. Never put background in here.
- `why`: one sentence on what changes depending on the answer.
- `options`: 2 to 4 answers, each at most 12 words, each a complete answer that does not need the others to make sense. Do not add an "other" option; the form has one.
- `recommended`: exactly one of the options, copied word for word.

One decision per question. If you are asking two things, write two questions.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","title":"...","context":"...","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

`context`, `options` and `recommended` are optional. An empty list ends the interview. Do not create any other file.
