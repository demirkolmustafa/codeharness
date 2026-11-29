# Task: challenge the specification draft

Read `docs/brief.md`, `docs/glossary.md` and the draft at `.harness/tmp/spec-business.md`.

You did not write the draft. Find what it misses. Write your findings to `{{outputFile}}`:

1. **Missing examples**: boundaries, empty or extreme values, invalid input, repeated or out-of-order actions, failure of anything the product depends on. Write each as Given / When / Then with realistic values.
2. **Ambiguities**: statements two reasonable people would read differently. Say what the two readings are.
3. **Contradictions** within the draft or with the brief.
4. **Examples that cannot be checked** as written, and how to make them checkable.

Be specific: each finding names the story or example it concerns.

Done when every story in the draft has been tested against all four headings. Write only your findings file.
