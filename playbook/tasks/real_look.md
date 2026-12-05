# Task: look at the real thing before anything is built

This product has to work with real sites and services. Everything the team builds, and every stand-in its tests use, will be shaped by what those places are really like. A stand-in invented from memory is the most common reason a product passes its own tests and then fails for real. Go and look, so that nobody has to guess.

Nothing is built yet. You are not testing. You are finding out.

Read `docs/architecture.md` and `docs/spec-examples.md` for what the product expects of each place.

## The places

{{places}}

## For each place you can reach

1. **See what the product will meet.** For a site, open the pages listed and any others you need. Note what is on the page, where the things the product needs are, whether they are in the page from the start or arrive later, what a signed-out visitor is shown instead, and any notice about automated use. For a service, make the smallest real call that shows what a real answer looks like.
2. **Compare with what the team assumed.** Read what the architecture and the examples expect of this place. Every difference is a surprise worth writing down: something that is not there, something with a different name, a sign-in wall, a limit on use, content that appears only after scrolling.
3. **Take a picture** of each page that matters.

Look, and change nothing on any site.

Describe structure, never people. Write "a list of posts, each with an author's name, a date and a text", not the names or the words themselves. Any sample you write down uses made-up values.

## A place you cannot reach

Say why under `why`, as one of these: you were given no browser; the place needs a sign-in and your browser is signed out; a key it needs is not stored; the place refused (say what it showed).

{{include:diary}}

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"summary":"...","places":[{"id":"P1","reached":true,"why":"","signedIn":true,"saw":"...","surprises":["..."],"notes":"..."}]}
```

- `summary`: for the product owner, two plain sentences: what you could look at, and the one thing the team most needs to know.
- `reached`: `true` only if you saw, in this run, what the product needs from that place. A sign-in page is not the place.
- `signedIn`: whether you were signed in when you saw it.
- `saw`: for the product owner, two or three plain sentences about what is really there.
- `surprises`: each difference from what the team assumed, as one plain sentence. Empty when everything is as assumed.
- `notes`: for the developers and the QA engineer: what they need in order to write code that works there and a stand-in that is faithful. Structure, names, how the data arrives, limits. At most 300 words, with no personal details.

Done when every place in the list has an entry: seen, or the reason it could not be. Your report is the one file you write.
