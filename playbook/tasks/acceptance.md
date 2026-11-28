# Task: write the acceptance tests for ticket {{ticketId}}

**{{ticketTitle}}**

These approved examples must hold when the ticket is done:

{{ticketExamples}}

Read `docs/architecture.md` for the public interfaces and the test tool, and `.harness/checks.json` for the `acceptance` command that will run your tests.

Write one automated test per example in the `acceptance/` folder. Requirements:

- Name each test with its example id (for instance "E3 ...") so it can be traced.
- Test through the public interface described in the architecture, never through internals.
- Assert exactly the outcome in "Then", with the values from the example.
- The product code does not exist yet, so the tests are expected to fail now. Do not write product code, stubs or mocks of the thing under test to make them pass.

Change only files under `acceptance/`.
