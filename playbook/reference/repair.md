How to repair:

1. **Take the problems one at a time.** For each, find the cause and fix it there.
2. **Pin it down.** Where a test can catch the problem, add one that fails without your fix and passes with it.
3. **Stay within the approved specification.** A problem that can only be solved by changing what the product is specified to do stays unfixed: name it in your final message, so the product owner can decide.
4. **Check.** Run the commands in `.harness/checks.json`. Tests and checks stay as strict as they were. The harness commits your work.

Done when every problem above is either fixed with its cause named, or listed in your final message as needing a specification change, and the checks you can run pass.
