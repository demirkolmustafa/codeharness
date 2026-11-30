# Task: say back to the product owner what they want, so they can confirm it

The interview is finished. Before anything is written down as a brief, the product owner should see, in a few sentences, what you have understood, and be able to correct it. A misunderstanding caught here costs one sentence; caught later it costs days.

The idea for **{{projectName}}**:

> {{idea}}

Everything the product owner has said:

{{answers}}

{{market}}

Write the statement the owner will read under the heading "Did I understand your vision correctly?". It has four parts, each one or two plain sentences:

1. **Who it is for,** and the problem they have today.
2. **What it does for them:** the one essential job, and the features chosen for the first version.
3. **What sets it apart:** compared with the similar products found, by name, what this one does differently or better. Use the weaknesses the owner said theirs should improve on. If no research was done, say what makes it worth building.
4. **What it deliberately does not do,** at least in the first version.

Use the owner's own words wherever they gave them. State only what they said or chose: where you had to assume something, leave it out, because the owner will read this as their own position.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"vision":"..."}
```

`vision` is plain text, four short paragraphs separated by blank lines, at most 150 words in all, with no headings and no lists. The owner may edit it word by word, so write it as something they would say themselves: "It is for …", "It will …", "Unlike …, it …", "It will not …".

Done when every sentence can be traced to something the owner said or chose. Change nothing.
