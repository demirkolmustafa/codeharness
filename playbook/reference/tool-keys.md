## Keys for the real services

The product owner has stored keys for outside services this product uses: {{names}}. For this task they are in the file `{{file}}`, in a form a shell can load.

- **Start the product with them.** Load the file in the same command that starts the product, for example `set -a; . {{file}}; set +a; npm start`. The product reads each key from the environment variable of the same name.
- **Never show them.** Do not print the file or a key. Do not put a key in your report, your diary or any other file, and do not pass one on a command line. Do not take a picture of a page that shows a key. The harness removes any key it finds in what you write, and tells the owner.
- **Use them sparingly.** A real service may charge for each call or limit how often it is called. Make the few calls that show whether the product works.
- A key that is missing or refused is a finding: say which key, and what the service answered.
