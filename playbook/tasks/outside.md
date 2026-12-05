# Task: name everything outside this computer that the product depends on

The architecture is written. Before the work is planned, the team needs one list: the real sites and outside services this product has to work with. The list decides three things: what the team goes and looks at before it builds, what is tried for real when the product is finished, and which keys the product owner is asked for.

Read `docs/brief.md`, `docs/spec.md` and `docs/architecture.md`. The approved examples are:

{{examples}}

List two kinds of thing:

- `site`: a website the product reads or acts on as a person's browser would. A page it takes something from, a page it adds something to, a site it opens for its user.
- `service`: something the product calls from its own code. A messaging service, a payment service, an AI model, a map, a database that someone else runs.

Leave out what the running product does not depend on: the package registry, the place the code is kept, documentation, fonts and icons, and anything on this computer. A product that works entirely on this computer has an empty list, and that is a correct answer.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"places":[{"kind":"site","name":"...","host":"example.com","what":"...","signIn":true,"pages":["https://www.example.com/..."],"examples":["E2"],"keys":["EXAMPLE_API_KEY"]}],"keys":[{"name":"EXAMPLE_API_KEY","what":"...","how":"1. ... 2. ..."}]}
```

For each place:

- `name`: what people call it.
- `host`: the site's name only, such as `example.com`. For a service, the name of the host the product calls if the architecture gives it, otherwise leave it empty.
- `what`: what the product does there, in one plain sentence.
- `signIn`: `true` if a person has to be signed in there to see what the product needs.
- `pages`: for a site, up to four addresses that would show whether the product can work there, the most telling first. Use the address of a public page, or of the kind of page every signed-in user has (their own feed, their own profile). Never an address that names a private person.
- `examples`: the ids of the approved examples that cannot be true unless this place behaves as the product expects.
- `keys`: the names of the keys the product needs to use this place for real. Each must also appear in the `keys` list.

For each key:

- `name`: the environment variable the product reads it from, exactly as `docs/architecture.md` names it, in capital letters, digits and underscores.
- `what`: what it is for, in one plain sentence.
- `how`: how the product owner gets one, as short numbered steps in one string, starting at the service's own website. Say so if it costs money or needs a payment card.

State only what the documents say. Where the architecture leaves open which service is used, list nothing for it. Write for a product owner who is not technical.

Done when every outside dependency named in the architecture is either in the list or is one of the kinds to leave out. Change nothing.
