# Task: check the facts the design will rest on

The architect is about to choose how this product is built. Your job is to look up, now, the facts those choices depend on, so that nobody builds from memory that may be out of date.

Read `docs/brief.md`, `docs/spec.md` and `docs/ux.md`, and `docs/market.md` if it exists. Check the open-source projects it lists before anything else: confirm each one's licence and current version at its repository.

## 1. List what needs checking

Write down the questions whose answers the design depends on. Typical ones:

- Which platform does the product run on, and what are its current rules and limits? (A browser's extension format, an app store's requirements, an operating system's permissions.)
- For each outside service the specification names: how is it called today, what does it need (an account, a key), what are its limits and its price?
- For each kind of tool the product clearly needs (a test runner, a way to drive a browser, a database): what is the well-supported choice today, and what is its latest stable version?
- Is there a maintained solution that already does a hard part of this product?

Keep to questions that would change the design. Five to ten is typical.

## 2. Answer each from a primary source

A primary source is the owner of the fact: the official documentation, the project's own repository or release notes, the service's own pricing page. Follow each claim back to it. A blog post or an answer on a forum is a lead to the source, never the source.

## 3. Write `docs/research.md`

One section per question:

- the answer, in two or three plain sentences;
- **Source:** the address of the page you read, and the date you read it;
- **What it means for this product:** one sentence.

Start the file with one line saying when the research was done. If you have no way to reach the internet from where you are working, write the same file from what you know, start it with the line `**Not checked against current sources: no internet access was available.**`, and mark each answer "from memory". That line matters more than a confident answer: the architect and the product owner need to know which facts are verified.

Then write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"checked":true,"findings":[{"question":"...","answer":"one plain sentence a product owner can follow","source":"https://..."}]}
```

`checked` is `true` only if you read the sources yourself during this task. List at most 8 findings, the ones that most affect the design or the owner's costs. Leave `source` empty for an answer from memory.

Done when every question in the file has an answer with its source or its "from memory" mark. Change only `docs/research.md`.
