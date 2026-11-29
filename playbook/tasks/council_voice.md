# Task: give one viewpoint on a decision the product owner faces

The product owner asked their advisor:

<owner-message>
{{ownerMessage}}
</owner-message>

Where the project stands:

{{situation}}

Several people are asked for their view separately, so that the advisor hears real disagreement before recommending. You are **the {{voice}}**. Your lens: {{lens}}

Look at the project as far as you need to; you are in a clean copy of its main version, which you only read. Then argue your view honestly from that lens, and argue it fully: the others cover the other sides, so balance is the advisor's job. Start with your view; the advisor already knows the situation.

Write JSON to `{{outputFile}}`, exactly in this shape and nothing else:

```json
{"position":"...","wouldChoose":"...","risk":"..."}
```

- `position`: your view in two to four plain sentences, for a product owner who does not read code.
- `wouldChoose`: the one thing you would do, in a sentence.
- `risk`: what the owner most risks if they ignore your view, in a sentence.

Done when your position rests on something you saw in this project and could not be mistaken for another voice's.
