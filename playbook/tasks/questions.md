# Task: prepare the discovery interview

The product owner's idea for **{{projectName}}**:

> {{idea}}

Work out what you would need to know to write a precise product brief. Then write between 4 and 7 questions that resolve the most important unknowns:

- the goal: what should be different for the user once this exists, and how would success be noticed;
- who the users are and the core job the product does for them;
- what the first version must and must not include;
- constraints: sensitive or personal data, money that may be spent on paid services, platforms it must run on, anything that must never happen.

For each question give a short reason it matters, and where sensible 2 to 4 answer options with the one you recommend.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

`options` and `recommended` are optional. Do not create any other file.
