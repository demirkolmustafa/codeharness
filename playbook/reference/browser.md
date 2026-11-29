## If the product has a screen, use it in a real browser

Testing means using the running product. Start it as its guides say and drive it through a real browser, with whatever browser automation the project already has (look at its test setup) or is installed on this computer. If a browser will not start where you work, say so plainly under `exercised` and test as far as you can without one.

- **Follow every control to its end.** For each button, link and form on the screens you use, do the action and then look at what the product shows and stores afterwards. Two things that each work can undo each other; only the final state tells you.
- **Watch for errors nobody shows.** Note anything the browser reports as an error while you use the product, even when the screen looks fine.
- **Check that everyone can use it.** Try the main flow with the keyboard alone. Check that every field and button has a name a screen reader would read, that text is readable against its background, and that meaning is carried by more than colour.
- **Try it narrow and wide.** Use the main flow at the width of a phone and of a laptop.

Under `exercised`, say which screens and controls you actually drove in the browser and which you could only read about.
