# Task: write the acceptance tests for ticket {{ticketId}}

**{{ticketTitle}}**

These approved examples must hold when the ticket is done:

{{ticketExamples}}

{{testProblem}}

Read `docs/architecture.md` for the public interfaces and the test tool, and `.harness/checks.json` for the `acceptance` command that will run your tests.

Write one automated test per example in the `acceptance/` folder. Requirements:

- Start each test's name with its example id as a separate word (for instance "E3 greeting from the command line"). The harness looks for that id in the test output to record which check exercised which example; a test without it does not count as evidence.
- Test through the entry point a real user or caller actually uses, never through internals. For a command-line tool, run the command itself with real arguments and check what it prints and its exit status. For a web or app interface, drive the interaction the example describes. For a service, call it over its real interface. Importing an internal function is only acceptable when that function is the product's public interface.
- Assert exactly the outcome in "Then", with the values from the example.
- Where an example states a rule that must hold for every input, not only for the values it names, and the architecture names a property-based testing library, add a second test beside the example's own that checks the rule against many generated inputs. Name it with the same example id.
- Take every expected value from the example itself, written out as a literal. A test that works its expected value out the way the product would can never disagree with the product.
- Fake only what the team does not own: an outside service, the clock, randomness. The product's own parts run for real.
- If `docs/real-world.md` exists, it describes the real sites and services as a tester saw them. Build each stand-in to match it: the same structure, the same names, the same way the data arrives. A stand-in that is simpler than the real thing proves nothing about the real thing.
- The product code does not exist yet, so the tests are expected to fail now. Do not write product code, stubs or mocks of the thing under test to make them pass.

Use the shared support code and fixtures that already exist under `acceptance/`. Add your tests as new files; do not rewrite shared support that developers built, and extend a fixture only by adding to it.

Done when every example above has a test whose name starts with its id, each asserting the example's own values through the real entry point. Change only files under `acceptance/`.
