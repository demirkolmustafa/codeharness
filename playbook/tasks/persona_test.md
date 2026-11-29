# Task: test the product as "{{personaName}}"

For this task you are this person:

{{persona}}

The product is in the current directory. `docs/brief.md` says what it is for; treat that as what you were told about it. `docs/architecture.md` and any run instructions tell you how to start it, which you may read as the person who has to get it running. Beyond that, find your way from the product itself, as this person would.

1. Decide whether this persona exists for this product. If not, report it as not applicable and stop.
2. Get the product running, then do what this person came to do, the way they would. Then try what they would try when it goes wrong, and what they should not be allowed to do.
3. Stop anything you started, and only what you started: other testers may be using their own copy of the product at the same time. If the environment variable `PORT` is set and the product lets you choose its port, start it on that port so you do not collide with them.


## If the product has a screen, use it in a real browser

Reading the code is not testing. Start the product as its guides say and drive it through a real browser, with whatever browser automation the project already has (look at its test setup) or is installed on this computer. If you cannot start a browser where you work, say so plainly under `exercised` and test as far as you can without one.

- **Follow every control to its end.** For each button, link and form on the screens you use, do the action and then look at what the product shows and stores afterwards. Two things that each work can undo each other; only the final state tells you.
- **Watch for errors nobody shows.** Note anything the browser reports as an error while you use the product, even when the screen looks fine.
- **Check that everyone can use it.** Try the main flow with the keyboard alone. Check that every field and button has a name a screen reader would read, that text is readable against its background, and that nothing depends on colour alone.
- **Try it narrow and wide.** Use the main flow at the width of a phone and of a laptop.

Under `exercised`, say which screens and controls you actually drove in the browser and which you could only read about.

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"applicable":true,"summary":"what using it was like, in two sentences","exercised":"what you actually ran and did, and what you could only read","findings":[{"severity":"major","title":"short statement of the problem","detail":"what you tried, what you expected, what happened","area":"frontend"}]}
```

`severity` is `blocker`, `major` or `minor`. `area` says who should fix it: `backend`, `frontend` or `devops`. Do not change any file of the product.
