// Tests for the utility set (eval/utility-cases.js) and its plan and verdict (eval/utility.js).
// Only stubs are run: no network, no model call, no cost.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { UTILITY_CASES, UTILITY_CLEAN, UTILITY_DEFECTS } from "../eval/utility-cases.js";
import { PLAN, estimateCost, runStub, scoreCassette, verdict } from "../eval/utility.js";
import { record } from "../eval/run.js";
import { MAX_CALLS } from "../eval/run.js";

const good = { cases: 30, expectedCount: 20, hits: 14, false_alarms: 4, errors: 0, unknown: 0, recall: 0.7, precision: 0.778, clean_silent: "8/10" };

test("utility set: 20 diffs with exactly one defect and 10 clean diffs, unique ids, ASCII", () => {
  assert.equal(UTILITY_DEFECTS.length, PLAN.defects);
  assert.equal(UTILITY_CLEAN.length, PLAN.clean);
  assert.ok(UTILITY_DEFECTS.every((c) => c.expected.length === 1 && !c.clean));
  assert.ok(UTILITY_CLEAN.every((c) => c.expected.length === 0 && c.clean));
  assert.equal(new Set(UTILITY_CASES.map((c) => c.id)).size, 30);
  assert.ok(UTILITY_CASES.length <= MAX_CALLS, "one live run must fit under the call ceiling");
  assert.ok(/^[\x00-\x7F]*$/.test(fs.readFileSync(new URL("../eval/utility-cases.js", import.meta.url), "utf8")));
});

test("utility set: every expected line is an added line of the diff, so the Action can show the finding", () => {
  for (const c of UTILITY_DEFECTS) {
    const want = c.expected[0];
    const file = c.files.find((f) => f.filename === want.file);
    assert.ok(file, c.id);
    const start = Number(/\+(\d+)/.exec(file.patch.split("\n")[0])[1]);
    let line = start;
    const added = new Set();
    for (const row of file.patch.split("\n").slice(1)) {
      if (row.startsWith("-")) continue;
      if (row.startsWith("+")) added.add(line);
      line += 1;
    }
    assert.ok(added.has(want.line), `${c.id}: line ${want.line} is not an added line`);
    assert.ok(want.keywords.length >= 2, c.id);
  }
});

test("plan: the numbers are the ones written down before any model run", () => {
  assert.deepEqual({ ...PLAN }, {
    defects: 20, clean: 10, lineTolerance: 2,
    usefulRecall: 0.6, rejectRecall: 0.4,
    usefulCleanSilent: 7, rejectCleanSilent: 4,
    usefulPrecision: 0.5, rejectPrecision: 0.33,
    minRecallOverBaseline: 0.2, maxErrors: 1,
  });
  assert.throws(() => { PLAN.usefulRecall = 0.1; }, TypeError);
});

test("stub reference: every defect found, no false alarm, verdict useful", async () => {
  const t = await runStub("reference");
  assert.equal(t.summary.hits, 20);
  assert.equal(t.summary.false_alarms, 0);
  assert.equal(t.summary.clean_silent, "10/10");
  assert.equal(verdict(t.summary, 0).verdict, "useful");
});

test("stub silent: nothing found, verdict not useful", async () => {
  const t = await runStub("silent");
  assert.equal(t.summary.hits, 0);
  assert.equal(t.summary.clean_silent, "10/10");
  assert.equal(verdict(t.summary, 0).verdict, "not useful");
});

test("stub noisy: a finding on every diff, verdict not useful", async () => {
  const t = await runStub("noisy");
  assert.equal(t.summary.clean_silent, "0/10");
  assert.ok(t.summary.false_alarms >= 10);
  assert.equal(verdict(t.summary, 0).verdict, "not useful");
});

test("stub rule-baseline: regular expressions do not solve this set", async () => {
  const t = await runStub("rule-baseline");
  assert.ok(t.summary.recall < PLAN.rejectRecall, `baseline recall ${t.summary.recall}`);
  assert.equal(verdict(t.summary, t.summary.recall).verdict, "not useful");
});

test("verdict: limits", () => {
  assert.equal(verdict(good, 0.1).verdict, "useful");
  assert.equal(verdict({ ...good, recall: 0.55, hits: 11 }, 0.1).verdict, "inconclusive");
  assert.equal(verdict({ ...good, recall: 0.35, hits: 7 }, 0.1).verdict, "not useful");
  assert.equal(verdict({ ...good, clean_silent: "6/10" }, 0.1).verdict, "inconclusive");
  assert.equal(verdict({ ...good, clean_silent: "4/10" }, 0.1).verdict, "not useful");
  assert.equal(verdict({ ...good, precision: 0.4 }, 0.1).verdict, "inconclusive");
  assert.equal(verdict({ ...good, precision: 0.3 }, 0.1).verdict, "not useful");
  // Good numbers, but regular expressions do almost as well: not worth a model call yet.
  assert.equal(verdict(good, 0.6).verdict, "inconclusive");
});

test("verdict: an incomplete or broken run is invalid, not judged", () => {
  assert.equal(verdict({ ...good, cases: 28 }, 0.1).verdict, "invalid");
  assert.equal(verdict(good, 0.1, { stale: 1 }).verdict, "invalid");
  assert.equal(verdict(good, 0.1, { missing: 2 }).verdict, "invalid");
  assert.equal(verdict({ ...good, errors: 2 }, 0.1).verdict, "invalid");
  assert.equal(verdict({ ...good, errors: 1, unknown: 1 }, 0.1).verdict, "invalid");
});

test("scoreCassette: a reply recorded for a different request is stale and not scored", async () => {
  const cassette = await record({ model: "stub-reference", source: "stub", stub: (body, t) => JSON.stringify({ result: "ok", analysis: "", summary: "", findings: t.expected.map((o) => ({ file: o.file, line: o.line, severity: "high", confidence: "high", message: o.keywords[0] })) }) }, UTILITY_CASES);
  cassette.replies["u-defect-01-page-offset"].request_sha256 = "0".repeat(64);
  delete cassette.replies["u-clean-10-comment-only"];
  const t = await scoreCassette(cassette);
  assert.deepEqual(t.stale, ["u-defect-01-page-offset"]);
  assert.deepEqual(t.missing, ["u-clean-10-comment-only"]);
  assert.equal(t.rows.length, 28);
  assert.equal(verdict(t.summary, 0, { stale: t.stale.length, missing: t.missing.length }).verdict, "invalid");
});

test("line tolerance: a finding two lines away counts, three lines away does not", async () => {
  const shifted = (n) => async () => {
    const cassette = await record({ model: "stub-shift", source: "stub", stub: (body, t) => JSON.stringify({ result: "ok", analysis: "", summary: "", findings: t.expected.map((o) => ({ file: o.file, line: o.line + n, severity: "high", confidence: "high", message: o.keywords[0] })) }) }, [UTILITY_DEFECTS[15]]);
    return (await scoreCassette(cassette, [UTILITY_DEFECTS[15]])).rows[0];
  };
  // u-defect-16: the expected line is 6 of 11, and lines 4..9 are all added lines.
  assert.equal((await shifted(2)()).hits, 1);
  assert.equal((await shifted(-2)()).hits, 1);
  assert.equal((await shifted(3)()).hits, 0);
});

test("cost estimate: 30 calls, input measured from the real requests, prices optional", async () => {
  const plain = await estimateCost();
  assert.equal(plain.calls, 30);
  assert.ok(plain.inputTokens > 5000 && plain.inputTokens < 100000, String(plain.inputTokens));
  assert.equal(plain.outputCeiling, 30 * 1500);
  assert.equal(plain.usdCeiling, null);
  const priced = await estimateCost({ inputUsdPerM: 3, outputUsdPerM: 15 });
  assert.ok(priced.usdTypical < priced.usdCeiling);
  assert.ok(priced.usdCeiling < 5, `a full run with an expensive model stays under 5 USD (${priced.usdCeiling})`);
});
