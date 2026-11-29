# Task: explain this to the product owner in simpler words

The product owner was shown the message below and pressed "Explain this more simply". They did not understand it well enough to decide. They are not a programmer and have not read the code.

**Heading:** {{gateTitle}}

**The message they were shown:**

{{gateText}}

{{gateContext}}

Read whatever you need in the project to understand what is really being asked: the files named above, `docs/brief.md`, `docs/spec.md`, `docs/glossary.md`. The result file is the one file you write.

Then write the explanation. It must let the product owner decide without reading anything else.

Order:

1. **What is being asked of you**, in one or two sentences.
2. **Why it came up**, in terms of the product and its users, not the code.
3. **What happens with each choice**: what follows if they agree, and what follows if they do not. If information is wanted from them, say exactly what to type and where they can find it.
4. **What I would do**, only if one choice is clearly safer or more usual; say why in one sentence. If it is a matter of their taste or their money, say that it is their call.

How to write it, in the manner of Simplified Technical English:

- Short sentences, about 20 words at most, one idea in each.
- Active voice and present tense. "The developer needs the price", not "the price is required".
- Common words. Use the same word for the same thing every time.
- Describe each thing by what it does for the user, in place of its name in the code.
- Where a technical term cannot be avoided, use it once and put it in `terms` with a meaning of one sentence.
- No more than about 150 words in `explanation`. Lay it out as Markdown: the four parts above as bold lead-ins, each followed by one to three short list points (`- `). No paragraph longer than two sentences.
- Every fact comes from the message or the project. If something is unknown, say that it is unknown.
- The request stays exactly what it was, and the decision stays theirs.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"explanation":"...","terms":[{"term":"...","meaning":"..."}]}
```

Done when a person who reads only your explanation could say what is being asked, what each choice leads to, and what to type if something must be typed.
