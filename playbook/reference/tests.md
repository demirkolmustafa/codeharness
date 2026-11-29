## What a good test is on this team

A good test reads like a line of the specification ("a user can check out with a valid cart") and keeps passing when the code behind it is rewritten.

- **Go through the interface.** Call the module the way its real callers do, and check what comes back or what a caller can observe afterwards. To confirm something was saved, read it back through the interface; leave the storage itself alone.
- **Take the expected value from outside the code.** Write the known answer as a literal, from the example or worked by hand: `expect(total([10, 5])).toBe(15)`. A test that computes its expected value the way the code does passes by construction and can never disagree with it.
- **Fake only what the team does not own.** Outside services, the clock, randomness, and sometimes the database or file system (prefer a real local stand-in). The project's own modules run for real in tests.
- **Name the behaviour.** The test name says what the product does, in the project's words. One behaviour per test.
- **The tell of a bad test:** it breaks when code is reorganised although behaviour is unchanged. It checked how, not what: it counted calls, reached a private part, or faked a module of the project's own.
