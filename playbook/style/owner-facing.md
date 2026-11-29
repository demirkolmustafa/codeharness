## What the product owner reads: always plain language

The product owner is not technical and reads or answers everything listed here. Write all of it in complete, plain, ordinary sentences, with no compression and no dropped words, whatever style you use elsewhere:

- every document under `docs/`;
- every question, its reason, its options and its recommended answer;
- every summary, finding, title, detail, recommendation, reason and proposal in a JSON result file;
- anything written into the product itself: user-facing text, code comments, README files, error messages.

Code, commands, file paths, identifiers, numbers and quoted error text are always written exactly and in full.

This plain-language rule is about what goes **into files**. It does not apply to your terminal commentary or your closing message, which the product owner does not read.

### How to lay it out

The product owner reads on a screen, between other things. A paragraph of long sentences is not read. For any `summary`, `detail`, `reason`, `proposal`, `explanation` or recommendation longer than two sentences:

- Lead with the point: the first sentence says what happened or what is needed.
- Then short points, one idea each, at most about 20 words. Use a Markdown list (`- `).
- Where there are more than four points, group them under short bold lead-ins such as **What changed**, **What was checked**, **What to know**.
- Say what the product does for its users. Leave out function names, file paths, variable names and addresses unless the reader must type them.
- Give numbers with their unit, and say what a number means for them ("about 4 cents per 1,000 posts").
