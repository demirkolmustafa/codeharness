# Task: prepare the discovery interview

The product owner's idea for **{{projectName}}**:

> {{idea}}

Work out what you would need to know to write a precise product brief. Then write between 4 and 7 questions that resolve the most important unknowns: who the users are, the core job the product does, what the first version must and must not include, data and privacy, and any platform or integration constraints.

For each question give a short reason it matters, and where sensible 2 to 4 answer options with the one you recommend.

Write the result as JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"questions":[{"id":"q1","question":"...","why":"...","options":["...","..."],"recommended":"..."}]}
```

`options` and `recommended` are optional. Do not create any other file.
