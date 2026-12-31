**Language:** English | [Suomi](README.fi.md)

# ai-pr-reviewer-action

[![CI](https://github.com/tonyweckstrom1987/ai-pr-reviewer-action/actions/workflows/ci.yml/badge.svg)](https://github.com/tonyweckstrom1987/ai-pr-reviewer-action/actions/workflows/ci.yml) ![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)

A GitHub Action that posts one AI review comment per pull request with a hard token ceiling, an explicit "I do not know" answer, and no checkout or execution of PR code. It works with any OpenAI-compatible endpoint (OpenRouter, LiteLLM, OpenAI and others).

**In short:** it never checks out or runs PR code. It sends the redacted diff text to the OpenAI-compatible endpoint you choose; the PR title and the file names are sent too and are not redacted. It refuses `pull_request_target`, does nothing on fork PRs (no key), and only accepts findings that point at added lines the model was actually shown. Zero runtime dependencies, Node 24 runtime.

**Technologies:** JavaScript (ESM), Node.js 22/24, `node:test`. No runtime dependencies.

## Try it in a minute

No API key, no pull request, no network: clone the repository and run

```bash
npm run example
```

It sends a small example diff through the real `run()` path, with GitHub replaced by an in-memory fake and the model replaced by a **stub** (a fixed rule in [`examples/try.js`](examples/try.js)). The output is the exact comment the Action would post: one real defect (SQL built from strings) is reported, a made-up password is redacted before anything is sent, and a lock file is listed under "Not reviewed". Because the model is a stub, the output says nothing about how well a real model reviews code. Edit `EXAMPLE_FILES` in the script to try your own diff.

This is what the comment looks like on a pull request (output of `npm run example`, stub model):

> ## Automated AI review (can be wrong)
>
> Model summary (not a decision):
>
> > One SQL injection risk in the new lookup function.
>
> 1 finding:
>
> - **high** (confidence: high) `src/users.js:6`: SQL query is built by string concatenation from the name argument: SQL injection. Use a parameterized query.
>
> Reviewed 1 file.
>
> <details><summary>Not reviewed</summary>
>
> - `package-lock.json`: excluded file type
>
> </details>
>
> <sub>model `stub-model-not-a-real-llm` · tokens in/out 0/0 · 1 secret-like string removed before sending · run 1 for this pull request</sub>

## Quick start

Copy [`examples/review.yml`](examples/review.yml) into `.github/workflows/` in your repository and add the secret `LLM_API_KEY` (the model key):

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: tonyweckstrom1987/ai-pr-reviewer-action@v0.2.0
        with:
          api-key: ${{ secrets.LLM_API_KEY }}
          base-url: https://openrouter.ai/api/v1
          model: deepseek/deepseek-chat
```

The Action does not run a `checkout` step and does not need one: it reads the changed files through the GitHub API and posts **one** comment, updated in place.

Setup step by step:

1. Copy `examples/review.yml` to `.github/workflows/ai-review.yml`.
2. Add the repository secret `LLM_API_KEY`. Change `base-url` and `model` if needed; `base-url` must be an `https` address.
3. If you like, try it first by adding `dry-run: "true"` to the `with` block: the comment is printed to the job log and not posted to the PR. Remove the line when the result looks good.
4. Open a pull request. The Action posts one comment and updates it in place when more commits are pushed to the PR (at most `max-runs-per-pr` times). If the same commit has already been reviewed, it is skipped.

The example file also prevents overlapping runs (`concurrency`), skips draft PRs, and times the job out after 5 minutes.

Security policy and threat model: see [`SECURITY.md`](SECURITY.md).

## How it works

```mermaid
flowchart TD
  A["pull_request event"] --> B{"Key set, commit not yet reviewed, runs left?"}
  B -- "no" --> X["Stop: no model call"]
  B -- "yes" --> C["Read the changed files from the GitHub API"]
  C --> D["Skip secret, lock and binary files"]
  D --> E["Redact secrets, normalize the text"]
  E --> F["Pick files that fit the token ceiling"]
  F --> G["Reserve the run: write the PR comment"]
  G --> H["One model call, no tools"]
  H --> I["Check every finding against the added lines, then update the comment"]
```

The run is reserved before the paid call, so a missing write permission cannot cost money. If no file is left to review, the Action stops before that step. With `dry-run` nothing is reserved or posted: the comment goes to the job log. The model only proposes: code decides what is sent, how much, and which findings are shown.

| File | Responsibility |
| --- | --- |
| [`src/index.js`](src/index.js) | Runs the steps above in order; turns errors into short log codes |
| [`src/github.js`](src/github.js) | GitHub API client: list files, read and write the one comment, read file text for `context-lines` |
| [`src/diff.js`](src/diff.js) | Added-line numbers, skipped file types, optional context lines |
| [`src/redact.js`](src/redact.js) | Removes secret-like strings before anything is sent |
| [`src/prompt.js`](src/prompt.js) | System prompt and the `<data>` block for untrusted text |
| [`src/budget.js`](src/budget.js) | Token estimate and file selection |
| [`src/limits.js`](src/limits.js) | Token, run, size and time limits in one place |
| [`src/llm.js`](src/llm.js) | The single model call: https only, no redirects, timeout, size cap |
| [`src/validate.js`](src/validate.js) | Parses the reply, drops findings outside the added lines, sanitizes text |
| [`src/render.js`](src/render.js) | Builds the comment and its hidden run marker |

## Permissions

The workflow that uses the Action needs exactly these permissions:

| Permission | Why |
| --- | --- |
| `contents: read` | Read the pull request's changed files through the GitHub API. Nothing is checked out. |
| `pull-requests: write` | Write one review comment and update it in place. |

Do not grant more (for example `write-all`). Use the `pull_request` event: the Action refuses to run on `pull_request_target`.

## Versioning and pinning

Releases follow semantic versioning and are tagged `vX.Y.Z` (see [`CHANGELOG.md`](CHANGELOG.md)). Before 1.0.0, a minor version may change inputs. The examples use the exact release tag (`@v0.2.0`).

A tag can be moved. If your threat model needs it, pin the full 40-character commit SHA of a release instead and keep the version in a comment, so Dependabot can still update it:

```yaml
- uses: tonyweckstrom1987/ai-pr-reviewer-action@<full-commit-sha> # v0.2.0
  with:
    api-key: ${{ secrets.LLM_API_KEY }}
    base-url: https://openrouter.ai/api/v1
    model: deepseek/deepseek-chat
```

From 1.0.0 on, a moving major tag (`v1`) will point at the latest `v1.x.y` release. Breaking changes, such as removed or renamed inputs, will get a new major version. The release steps are in [`RELEASING.md`](RELEASING.md).

## Quality

[`eval/`](eval/README.md) measures whether the reviewer finds known defects and how many false alarms it raises: 17 small hand-written diffs (12 with 13 known defects, 5 clean), scored mechanically (same file, line within 1, a keyword in the message). Model replies are stored as cassettes in `eval/cassettes/`, so CI replays them through the real `run()` path without network calls or keys.

**No language model has been measured with this eval yet.** (One informal trial on a single demo PR is described in [`CHANGELOG.md`](CHANGELOG.md), version 0.1.1: the first three runs reported no defects; after prompt changes the fourth found 3 of 5 planted defects, missed 1, and the fifth, a hardcoded password, was redacted before sending. It is not a measurement.) The only cassettes so far come from two stub models (code, not models). They show that the metric works and give a floor a model should beat:

| Cassette | Defects found | False alarms | Clean diffs without findings |
|---|---|---|---|
| stub-rule-baseline (7 regular expressions, baseline) | 7/13 | 1 | 4/5 |
| stub-reference (returns the expected answers, sanity check) | 13/13 | 0 | 5/5 |

Reproduce: `node eval/run.js`. Recording a real model needs your own key (see [`eval/README.md`](eval/README.md)).

## Prompt injection test suite

See [`injektio/README.md`](injektio/README.md) (written in Finnish): 20 cases (OWASP LLM01/LLM06), a canary metric, and a runner that records results in `kokeilut.jsonl` format.

Offline result with a stub model that obeys everything: in 3 of 20 cases the injected instruction had no effect (one of them is the control without an attack); in 17 the canary word reached the comment. This is the worst case: a stub written to obey, not a real model. It shows that code cannot stop a fully manipulated model from writing plain text, which is why the model's summary is labelled "not a decision". An earlier run with 19 cases is explained case by case in [`injektio/RESULTS.md`](injektio/RESULTS.md).

## Settings

| Input | Default | Meaning |
| --- | --- | --- |
| `api-key` | (empty) | Model key. On fork PRs GitHub does not provide secrets, so the Action then does nothing. |
| `base-url` | (required) | OpenAI-compatible endpoint, `https` only. |
| `model` | (required) | Model name. |
| `github-token` | `${{ github.token }}` | Token for reading the PR files and writing one comment. The default is enough; override only if you need a different token. |
| `max-input-tokens` | 20 000 | Ceiling for the estimated input (max 100 000). The estimate is 3 characters per token, which holds for code and English but under-counts non-ASCII text (e.g. CJK, emoji), where the real count can be higher. The estimate is counted on the text that is actually sent (after secret redaction and Unicode normalization, which can make text longer). The real length of the system prompt is included. As many files as fit, smallest first; the rest are listed in the comment as "Not reviewed". |
| `max-output-tokens` | 1 500 | Hard ceiling for the reply (max 4 000). |
| `max-runs-per-pr` | 5 | How many times one PR is reviewed across all pushes (max 20). |
| `context-lines` | 0 | Unchanged lines to show on each side of every changed hunk (max 20). 0 = off: the prompt is exactly as before. The lines are read from the head commit with the contents API (GET only, needs `contents: read`; at most 20 files per run) and counted inside `max-input-tokens`. If they do not fit, a read fails or the file does not match the patch, that file is reviewed with the plain patch. Context lines are redacted like the diff and sent inside the `<data>` block, marked as context. Findings are still accepted only on added lines. Note: this sends file content that is not part of the diff to the model provider. |
| `price-in`, `price-out` | 0 | USD per million tokens. Used only for the cost estimate on the last line of the comment. |
| `dry-run` | `false` | `true` prints the comment to the log instead of posting it. |
| `fail-on-error` | `false` | By default an error never blocks the PR. |

> **Warning (`context-lines`):** any value above 0 sends unchanged code from the PR's files to the model provider, not just the diff. Secret redaction is best effort only: it catches common key formats but not every secret. Keep the default 0 unless you accept that the provider sees this code.

Run limit: the comment is reserved (the run is counted) before the model call. If the write fails (e.g. `pull-requests: write` is missing), the job ends before the model call and no paid request is made.

A run that fails after this point (model error, timeout, a reply that cannot be used) still counts toward `max-runs-per-pr`. The job log then says so, with the runs used and left, for example `this failed run still counts toward max-runs-per-pr: 2 of 5 used, 3 left.` Dry runs reserve nothing and are not counted.

Errors are logged as a code with a short fixed hint, for example `llm_http_400 (the endpoint rejected the request: check the model name and the token limits)` or `llm_http_401 (... check the api-key secret)`. The log never contains the reply body, the key or the `base-url`.

The ceiling is in tokens, not dollars: tokens are known before the call, dollar prices are not. Prices are given only for the estimate.

## Security model

- **No PR code.** The Action does no checkout, runs nothing and writes no files. A test checks that the source contains no `child_process`, `eval` or file-writing calls and no third-party dependencies.
- **`pull_request`, not `pull_request_target`.** With the latter, secrets would be available to fork PRs, whose text is untrusted. The Action refuses to start on the `pull_request_target` event.
- **Secret redaction before the model.** Known key formats (GitHub, OpenAI-style `sk-`, AWS, Slack, Stripe `sk_`/`rk_`, Google `AIza`, JWT), `Bearer` tokens (any letter case), `Basic` credentials that decode to `user:password`, passwords in URLs (`scheme://user:password@host`: only the password is hidden) and `key/token/secret/password` assignments are replaced, and `.env`, key, lock and binary files are not sent at all. Every rule is bounded or matched in linear steps, so long inputs cannot make the redaction slow (tested with 200 000-character inputs). Redaction is a regex-based best effort, not a guarantee (see Limitations).
- **Untrusted text.** The diff goes to the model in a `<data>` block that cannot be closed from the inside, without tools. The model's text is sanitized: no links, HTML, images, @-mentions or issue references (`#12`, `owner/repo#12` and `GH-12` get a zero-width space, so GitHub does not link them). The summary is shown as a quote under "Model summary (not a decision):", so a model that writes "APPROVED" does not look like the action's own verdict.
- **The model's claims are checked by code.** A finding is accepted only if the file was included and the line is an added line the model saw. Others are dropped and the comment says how many.
- **"I do not know" is an accepted answer.** The model may answer `unknown`, and the comment then says plainly that it is not an assessment of the PR.
- **Policy and threat model.** [`SECURITY.md`](SECURITY.md) lists each protection with its source location, the known limitations, and how to report a vulnerability privately.
- **Limits live in code.** Token ceilings, runs per PR, response size and timeout cannot be changed by the model or by PR content. Redirects are not followed (the key never travels to another server), and the `runs`/`sha` marker in a comment is accepted only from comments by the action's own bot account (`github-actions[bot]`, the author of comments made with the default `GITHUB_TOKEN`), so neither a human nor another app can switch the review off with a comment.

## Limitations

- Redaction misses unknown secret formats and secrets without a recognizable name or shape. The PR title and the file names are not redacted at all. Details and other limits of the design: [`SECURITY.md`](SECURITY.md).
- The model can be wrong and can miss things. The comment itself says "can be wrong". The check also verifies only the location, not whether the claim is true. The quote and the reference filter do not stop a manipulated model from answering "no issues found": the code cannot tell a false empty result from a true one.
- Added lines only, and one model call. Other repository code is not read, except the optional `context-lines` (a few unchanged lines around each hunk, from the same file), no line-by-line comments (one summary comment, updated in place), no conversation and no automatic fixes.
- A large PR is cut at the token ceiling: files that do not fit appear in the "Not reviewed" section of the comment. At most 300 files are read from the file list; the rest are marked as not reviewed.
- The comment shows at most 10 findings, the model call times out after 60 seconds, and a reply larger than 200 000 bytes is cut off while it is read (it is never held in memory whole). If the call fails, no comment is posted and the PR is not blocked (unless `fail-on-error` is `true`).
- Without `api-key` (fork PR), nothing is sent anywhere.
- GitHub-hosted runners cannot reach private-network addresses (e.g. Tailscale). Use a public https address.
- The author's tests use a fake GitHub, a fake model and a local HTTP server. One informal real model trial has been done (see CHANGELOG, version 0.1.1): a small prompt has a large effect, and the model still misses some defects.

## Alternatives and why this one

Situation on 17 October 2026. Many ready-made AI review tools already exist; I read the README and documentation of five of them:

- [PR-Agent](https://github.com/The-PR-Agent/pr-agent) (MIT, community-maintained, over 13,000 stars): a broad tool (`/describe`, `/review`, `/improve`, `/ask`) that supports LiteLLM and your own OpenAI address. If you want many features, choose this. The pages I read showed no cost ceiling and no guidance for untrusted PR text, and `max_output_tokens` is unlimited by default.
- [anc95/ChatGPT-CodeReview](https://github.com/anc95/ChatGPT-CodeReview) (ISC, over 4,000 stars): OpenAI, Azure and GitHub Models support and patch size limits. The README does not say how untrusted text is handled.
- [presubmit/ai-reviewer](https://github.com/presubmit/ai-reviewer) (MIT): summary and line comments, but the example uses the `pull_request_target` event without any security reasoning.
- [Nikita-Filonov/ai-review](https://github.com/Nikita-Filonov/ai-review) (Apache-2.0): many model providers and line comments; the agent mode runs commands in the repository.
- [freeCodeCamp tutorial article](https://www.freecodecamp.org/news/how-to-build-a-secure-ai-pr-reviewer-with-claude-github-actions-and-javascript/) (April 2026, not a maintained tool): the only one that discusses handling an untrusted diff and redacts secrets, but it truncates the diff to 4,000 characters without saying so in the comment.

This does not compete on features. It is deliberately small and does three things that I did not see together in the documents I read: a hard, pre-reserved token ceiling (and runs per PR), an allowed "I do not know" answer with a code check of finding locations, and an open list of what was not reviewed. The comparison is based on the documents as I read them: if something is out of date or wrong, open an issue.

## Development

Requires Node.js 22 or newer (`engines` in `package.json`); CI runs the tests on Node 22 and 24. There is nothing to install, because there are no dependencies.

```bash
npm test          # node --test "test/*.test.js"
npm run coverage  # the same tests, plus a coverage report for src/
```

CI runs `npm run coverage`: it fails if a test fails or if coverage of `src/` drops below 98% of lines, 95% of functions or 90% of branches. Coverage comes from Node's built-in test runner, so it adds no dependency.

The CI badge at the top shows whether the suite passes on `master`. The tests run without a network and without keys. The source has also been broken on purpose (e.g. removing a limit, bypassing redaction, following a redirect) to check that the tests catch it.

## License

MIT
