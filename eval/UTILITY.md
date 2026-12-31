# Utility measurement: does the reviewer find real defects?

The quality metric in [`README.md`](./README.md) proves that the pipeline and the scorer work. Its defects are obvious, and a hit is often decided by one keyword. This second set asks a harder question: **does a model find defects that need reading the code, and how much noise does it add to correct code?**

No model has been run against this set yet. This file is the plan, written before any run. The numbers in the plan are fixed in `PLAN` in [`utility.js`](./utility.js), and a test fails if they change.

## The set

[`utility-cases.js`](./utility-cases.js): 30 small diffs, JavaScript and Python, written for this metric.

- **20 diffs with exactly one known defect.** No pattern gives them away: a 1-based page used as an offset, an inverted permission check, an expiry comparison the wrong way round, seconds passed as milliseconds, `sort()` without a comparator on numbers, `forEach` with an async callback, a cache key that leaves out the locale, `toFixed` concatenating a string, Python `is` on a string, a late-binding lambda, `dict.get(key, []).append`, a default of 0 retries, an arrow function without `return`, a comparison with `NaN`, an `endsWith` domain allowlist, a retry loop that never ends, a signature check that fails open, an inner loop using the outer index, a slice one too short, and query parameters in the wrong order.
- **10 clean diffs.** Several are traps that look like a classic defect but are correct: a `<=` loop over 1-based page numbers, a template literal in a parameterized query, a `try`/`except` that catches one expected error, a signature check that fails closed.

The rule baseline (7 regular expressions, `stub-models.js`) finds 0 of the 20 defects and raises one false alarm on a trap. That is the point of the set.

## Metrics

Same scorer as the quality metric (`score.js`), with a line tolerance of 2 instead of 1, because for some of these defects two nearby lines are equally reasonable places to comment.

- **Recall** (primary): defects found / 20. A hit needs the right file, a line within 2 and one of the case's keywords in the message.
- **Clean silent**: clean diffs that got no finding at all, out of 10.
- **Precision**: hits / (hits + false alarms), over all 30 diffs.
- **Recall above the rule baseline**: a model has to beat plain regular expressions clearly.

## Expectations and limits (fixed before the run)

| | Useful | Not useful (reject) |
|---|---|---|
| Recall | at least 0.60 (12 of 20) | below 0.40 (fewer than 8 of 20) |
| Clean diffs silent | at least 7 of 10 | 4 or fewer of 10 |
| Precision | at least 0.50 | below 0.33 |
| Recall above rule baseline | at least 0.20 | - |

- **Useful**: every limit in the first column holds.
- **Not useful**: any limit in the second column is crossed.
- **Inconclusive**: anything in between. Read the misses and the false alarms by hand before deciding.
- **Invalid**: stale or missing replies, or more than one error or "unknown" answer. Fix the run first; do not judge the model.

What we expect, written down so it can turn out wrong: a current mid-priced model finds 12 to 16 of the 20 defects and comments on 2 to 4 of the clean diffs. A model that finds fewer than 8 is not worth running on real pull requests.

## What the numbers can and cannot show

- 20 defects are a small sample. One defect is 5 percentage points of recall, and the 95 % interval around a measured 0.60 is roughly 0.39 to 0.78. The limits above are far apart for that reason. A difference of two or three hits between two models means nothing.
- One run per model at `temperature` 0. Providers are not fully deterministic, so a second recording can differ by a case or two.
- Keyword matching is crude. A correct finding in other words counts as a miss and as a false alarm. Before a "not useful" or "inconclusive" verdict is published, read every false alarm in the report by hand.
- The diffs are still small and self-contained. Real pull requests have more context and less obvious intent. A "useful" verdict here is a reason to try the reviewer on real pull requests, not proof that it helps there.
- The set was written by one author, with an AI assistant. Defects the author did not think of are not in it.

## Running

```bash
node eval/utility.js --cost                        # size of one run, no model call
node eval/utility.js --stub reference              # stubs: reference, rule-baseline, silent, noisy
npm test                                           # runs the stubs and checks the plan
```

Recording a real model costs money and is never done by tests or CI:

```bash
LLM_API_KEY=... node eval/utility.js --record --base-url https://api.example.com/v1 --model MODEL-NAME --out /tmp/MODEL-NAME.json
node eval/utility.js --cassette /tmp/MODEL-NAME.json
```

Read the cassette before you commit it. The key is read only from the environment and is not stored.

## Cost of one run

Measured from the requests the Action would really send for the 30 diffs (`node eval/utility.js --cost`):

| | Tokens |
|---|---|
| Calls | 30 |
| Input, upper estimate (characters / 3) | 24,785 |
| Output, hard ceiling (30 x 1,500) | 45,000 |
| Output, typical reply (30 x 300, an assumption) | 9,000 |

Cost = input tokens x input price + output tokens x output price. With three example price levels (US dollars per million tokens; check the provider's current prices before you run):

| Example price level (input / output) | Typical | Ceiling |
|---|---|---|
| 0.20 / 0.80 | 0.012 | 0.041 |
| 3 / 15 | 0.209 | 0.749 |
| 15 / 75 | 1.047 | 3.747 |

Reasoning models can bill hidden reasoning tokens as output. The ceiling above still holds if the provider counts them inside `max_tokens`; if it does not, set a spend limit on the key before recording.
