# Task: find what users of products like this complain about, and what is considered good practice

A product owner is about to specify a new product. You find out where existing products of this kind let their users down, and what the people who build them have learned, so that this product can do better from the start. Two colleagues look, separately, at the competing products' features and at open-source projects.

The idea for **{{projectName}}**:

> {{idea}}

What the product owner has said so far:

{{answers}}

## How to work

1. **Find the complaints.** Look where users of this kind of product speak freely: reviews, community forums, the problem lists of open-source alternatives. Keep the complaints that come up again and again, at most 8. One person's bad day is not a finding.
2. **Find the good practice.** Look for guidance from the people who run the platform the product would live on, and from teams that built similar products: what to do about privacy, permissions, speed, accessibility, and trust. At most 6 points, each one something this product could act on.
3. **Turn each into a decision.** For every complaint and practice, say in one sentence what this product owner would have to decide because of it.

{{include:sources}}

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"checked":true,"note":"","complaints":[{"text":"the complaint, as a user would say it","about":"which product or kind of product","source":"https://...","decision":"what this owner should decide because of it"}],"practices":[{"text":"the practice, in one plain sentence","source":"https://...","decision":"what this owner should decide because of it"}]}
```

Write for a product owner who is not technical. Done when every entry has its source (or `checked` is `false`) and its decision. Change nothing.
