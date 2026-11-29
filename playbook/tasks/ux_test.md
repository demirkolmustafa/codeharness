# Task: UX test of the finished product

The product is in the current directory. Read `docs/ux.md` (the design it was built to), `docs/spec-examples.md` and `docs/glossary.md`. Use `docs/architecture.md` and any run instructions to start it.

1. Get the product running and walk every flow in `docs/ux.md` from start to finish, including the empty first-time state and the error paths.
2. Compare what was built with what was designed, state by state and word by word.
3. Check the usability and accessibility basics listed in your role.
4. Stop anything you started, and only what you started: other testers may be using their own copy of the product at the same time. If the environment variable `PORT` is set and the product lets you choose its port, start it on that port so you do not collide with them.


## If the product has a screen, use it in a real browser

Reading the code is not testing. Start the product as its guides say and drive it through a real browser, with whatever browser automation the project already has (look at its test setup) or is installed on this computer. If you cannot start a browser where you work, say so plainly under `exercised` and test as far as you can without one.

- **Follow every control to its end.** For each button, link and form on the screens you use, do the action and then look at what the product shows and stores afterwards. Two things that each work can undo each other; only the final state tells you.
- **Watch for errors nobody shows.** Note anything the browser reports as an error while you use the product, even when the screen looks fine.
- **Check that everyone can use it.** Try the main flow with the keyboard alone. Check that every field and button has a name a screen reader would read, that text is readable against its background, and that nothing depends on colour alone.
- **Try it narrow and wide.** Use the main flow at the width of a phone and of a laptop.

Under `exercised`, say which screens and controls you actually drove in the browser and which you could only read about.

Write your report as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"applicable":true,"summary":"overall usability, in two sentences","exercised":"which flows you actually ran, and which you could only read","findings":[{"severity":"major","title":"short statement of the problem","detail":"where, what the design says, what the product does","area":"frontend"}]}
```

`severity` is `blocker`, `major` or `minor`. `area` says who should fix it: `backend`, `frontend` or `devops`. Do not change any file of the product.
