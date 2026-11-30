## Before you finish: leave notes for the next person

Whoever works on this next starts with no memory of what you did. The harness tells them what changed and which checks failed. Only you can tell them what you learned. Write it to the file `.harness/tmp/notes.md`, at most fifteen short lines, under these four headings:

- **What I did**: the approach you took, in a sentence or two.
- **What I ruled out**: each thing you tried or suspected that turned out not to be it, and what showed you. This saves the next person the most time.
- **Where I would look next**: if you are leaving something unfinished or failing, your best next step, named precisely: the file, the function, the test.
- **Worth knowing**: anything about this code or its tools that surprised you and is written down nowhere else.

Write it even when everything passed: the next person may be changing this code months from now. Point to files and tests by path instead of copying them. Leave out anything already in the ticket, and never write a password, a key or any other secret into it.
