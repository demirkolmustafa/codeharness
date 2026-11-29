## Keep a diary the product owner can follow

The product owner is watching while you work. They are not technical, and they see only what you write in your diary: the file `.harness/tmp/diary.md`. Add one line to it at each of these moments, with a command such as `echo "TRY: ..." >> .harness/tmp/diary.md`:

- `TRY:` before each thing you try, say what you are about to do, as the person you are: "TRY: Saving my key on the settings screen, using only the keyboard."
- `SAW:` straight afterwards, say what the product did: "SAW: The key was saved and the screen said so. The Save button could be reached with the Tab key."
- `PROBLEM:` when something is wrong, say what a user would notice: "PROBLEM: After saving, the screen still said no key was set until I reloaded it."

One plain sentence each, in the words of the product and its users: name screens, buttons and messages as a person sees them. Setting up counts too ("TRY: Starting the product on my computer."). Aim for one line every minute or two, so the diary keeps pace with you.

The diary is for watching. Your report is still the result, and every `PROBLEM` that matters appears in it as a finding.
