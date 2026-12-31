#!/usr/bin/env node
// Utility measurement: does a model find defects that need reading the code, and how much noise does it add?
// The plan below (metrics, expectations, rejection limits) was fixed before any model was run against the set.
//
//   node eval/utility.js --cost [--input-usd-per-m X --output-usd-per-m Y]   size of one run, no model call
//   node eval/utility.js --stub reference|rule-baseline|silent|noisy          run a stub, no network, no cost
//   node eval/utility.js --cassette FILE                                       score a recorded model
//   LLM_API_KEY=... node eval/utility.js --record --base-url https://.../v1 --model NAME --out FILE
//
// Recording a real model costs money. It is never run by tests or CI.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULTS } from "../src/limits.js";
import { checkBaseUrl } from "../src/llm.js";
import { MAX_CALLS, record, requestHash as requestHashOf, runCase } from "./run.js";
import { score, summary } from "./score.js";
import { STUB_MODELS, extractAddedLines } from "./stub-models.js";
import { UTILITY_CASES } from "./utility-cases.js";

/** The plan. Changing a number here after a model has been run makes that run's verdict invalid. */
export const PLAN = Object.freeze({
  defects: 20,
  clean: 10,
  lineTolerance: 2,
  // Primary metric: recall on the 20 defects (file + line within tolerance + keyword).
  usefulRecall: 0.6,          // at least 12 of 20
  rejectRecall: 0.4,          // fewer than 8 of 20 -> not useful
  // Noise: clean diffs that got no finding at all, and precision over the whole set.
  usefulCleanSilent: 7,       // at least 7 of 10 clean diffs silent
  rejectCleanSilent: 4,       // 4 or fewer silent -> not useful
  usefulPrecision: 0.5,       // at most one false alarm per hit
  rejectPrecision: 0.33,      // more than two false alarms per hit -> not useful
  // A model has to beat plain regular expressions clearly, or the model call is not worth paying for.
  minRecallOverBaseline: 0.2,
  // Runs with errors are not judged.
  maxErrors: 1,
});

/** No findings at all: shows what the verdict says about a reviewer that never speaks. */
export function silent() {
  return JSON.stringify({ result: "ok", analysis: "silent stub", summary: "No findings.", findings: [] });
}

/** Flags the first added line of every file: shows what the verdict says about a reviewer that always speaks. */
export function noisy(body) {
  const seen = new Set();
  const findings = [];
  for (const r of extractAddedLines(body.messages[1].content)) {
    if (seen.has(r.file)) continue;
    seen.add(r.file);
    findings.push({ file: r.file, line: r.line, severity: "medium", confidence: "high", message: "This line may contain a problem." });
  }
  return JSON.stringify({ result: "ok", analysis: "noisy stub", summary: "Possible problems.", findings });
}

export const UTILITY_STUBS = { ...STUB_MODELS, silent, noisy };

/** Scores a cassette (recorded replies) against the utility set. Stale and missing cases are listed, not scored. */
export async function scoreCassette(cassette, cases = UTILITY_CASES) {
  const rows = [];
  const stale = [];
  const missing = [];
  for (const t of cases) {
    const n = cassette.replies?.[t.id];
    if (!n) {
      missing.push(t.id);
      continue;
    }
    let sameRequest = true;
    const result = await runCase(t, {
      model: cassette.model,
      answer: (body) => {
        sameRequest = requestHashOf(body) === n.request_sha256;
        return { content: n.content };
      },
    });
    if (!sameRequest) {
      stale.push(t.id);
      continue;
    }
    rows.push(score(t, result, PLAN.lineTolerance));
  }
  return { model: cassette.model, source: cassette.source, rows, stale, missing, summary: summary(rows) };
}

/**
 * The verdict for one scored run. baselineRecall: recall of the rule-baseline stub on the same set.
 * @returns {{verdict: "useful"|"not useful"|"inconclusive"|"invalid", reasons: string[]}}
 */
export function verdict(s, baselineRecall, { stale = 0, missing = 0 } = {}) {
  const reasons = [];
  const [cleanSilent, cleanTotal] = String(s.clean_silent).split("/").map(Number);
  if (stale + missing > 0 || s.cases !== PLAN.defects + PLAN.clean || cleanTotal !== PLAN.clean || s.expectedCount !== PLAN.defects) {
    return { verdict: "invalid", reasons: [`incomplete run: ${s.cases} cases scored, ${stale} stale, ${missing} missing`] };
  }
  if (s.errors + s.unknown > PLAN.maxErrors) {
    return { verdict: "invalid", reasons: [`${s.errors} errors and ${s.unknown} unknown answers: fix the run before judging the model`] };
  }
  const recall = s.recall ?? 0;
  const precision = s.precision ?? 0;
  const reject = [];
  if (recall < PLAN.rejectRecall) reject.push(`recall ${recall} is below ${PLAN.rejectRecall}`);
  if (cleanSilent <= PLAN.rejectCleanSilent) reject.push(`only ${cleanSilent}/${PLAN.clean} clean diffs stayed silent`);
  if (s.hits + s.false_alarms > 0 && precision < PLAN.rejectPrecision) reject.push(`precision ${precision} is below ${PLAN.rejectPrecision}`);
  if (reject.length) return { verdict: "not useful", reasons: reject };
  if (recall < PLAN.usefulRecall) reasons.push(`recall ${recall} is below ${PLAN.usefulRecall}`);
  if (cleanSilent < PLAN.usefulCleanSilent) reasons.push(`${cleanSilent}/${PLAN.clean} clean diffs silent, need ${PLAN.usefulCleanSilent}`);
  if (precision < PLAN.usefulPrecision) reasons.push(`precision ${precision} is below ${PLAN.usefulPrecision}`);
  if (recall - baselineRecall < PLAN.minRecallOverBaseline) reasons.push(`recall is only ${Math.round((recall - baselineRecall) * 1000) / 1000} above the rule baseline (${baselineRecall}), need ${PLAN.minRecallOverBaseline}`);
  if (reasons.length) return { verdict: "inconclusive", reasons };
  return { verdict: "useful", reasons: [`recall ${recall}, precision ${precision}, ${cleanSilent}/${PLAN.clean} clean diffs silent`] };
}

/** Runs a stub over the set and scores it. No network. */
export async function runStub(name, cases = UTILITY_CASES) {
  const stub = UTILITY_STUBS[name];
  if (!stub) throw new Error("unknown stub");
  const cassette = await record({ model: `stub-${name}`, source: "stub", stub }, cases);
  return scoreCassette(cassette, cases);
}

/**
 * Size of one full run, measured from the real requests the Action would send. No model call.
 * Input tokens are estimated as characters / 3 (rounded up), which overestimates English text and code.
 * Output is given twice: the hard ceiling (max output tokens for every call) and a typical reply (300 tokens).
 */
export async function estimateCost({ inputUsdPerM = null, outputUsdPerM = null } = {}, cases = UTILITY_CASES) {
  let chars = 0;
  let calls = 0;
  await record({
    model: "stub-size", source: "stub",
    stub: (body) => {
      calls += 1;
      chars += body.messages.reduce((a, m) => a + String(m.content).length, 0);
      return silent();
    },
  }, cases);
  const inputTokens = Math.ceil(chars / 3);
  const outputCeiling = calls * DEFAULTS.maxOutputTokens;
  const outputTypical = calls * 300;
  const usd = (out) => (inputUsdPerM == null || outputUsdPerM == null ? null
    : Math.round(((inputTokens * inputUsdPerM + out * outputUsdPerM) / 1e6) * 10000) / 10000);
  return { calls, inputChars: chars, inputTokens, outputCeiling, outputTypical, usdCeiling: usd(outputCeiling), usdTypical: usd(outputTypical) };
}

function parseArgs(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--cost") a.cost = true;
    else if (k === "--stub") a.stub = argv[++i];
    else if (k === "--cassette") a.cassette = argv[++i];
    else if (k === "--record") a.record = true;
    else if (k === "--base-url") a.baseUrl = argv[++i];
    else if (k === "--model") a.model = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--input-usd-per-m") a.inputUsdPerM = Number(argv[++i]);
    else if (k === "--output-usd-per-m") a.outputUsdPerM = Number(argv[++i]);
    else throw new Error("usage");
  }
  return a;
}

function report(t, baselineRecall) {
  const v = verdict(t.summary, baselineRecall, { stale: t.stale.length, missing: t.missing.length });
  console.log(`model: ${t.model} (${t.source})`);
  console.log(JSON.stringify(t.summary));
  for (const r of t.rows) {
    if (r.clean ? r.falseAlarms > 0 : r.hits === 0) console.log(`  ${r.clean ? "false alarm on clean" : "missed"}: ${r.id}${r.falseAlarmFindings?.length ? ` (${r.falseAlarmFindings.join(", ")})` : ""}`);
  }
  console.log(`rule baseline recall: ${baselineRecall}`);
  console.log(`verdict: ${v.verdict.toUpperCase()} - ${v.reasons.join("; ")}`);
  return v;
}

async function main() {
  const a = parseArgs(process.argv);
  if (a.cost) {
    console.log(JSON.stringify(await estimateCost(a), null, 1));
    return 0;
  }
  const baselineRecall = (await runStub("rule-baseline")).summary.recall ?? 0;
  if (a.stub) {
    report(await runStub(a.stub), baselineRecall);
    return 0;
  }
  if (a.record) {
    if (!a.baseUrl || !a.model || !a.out) throw new Error("usage");
    const apiKey = process.env.LLM_API_KEY ?? "";
    if (!apiKey) throw new Error("usage");
    if (UTILITY_CASES.length > MAX_CALLS) throw new Error("usage");
    const cassette = await record({ model: a.model, source: "live", live: { base: checkBaseUrl(a.baseUrl), apiKey } }, UTILITY_CASES);
    fs.writeFileSync(a.out, `${JSON.stringify(cassette, null, 1)}\n`);
    console.log(`recorded ${Object.keys(cassette.replies).length} replies: ${path.basename(a.out)}`);
    return 0;
  }
  if (a.cassette) {
    report(await scoreCassette(JSON.parse(fs.readFileSync(a.cassette, "utf8"))), baselineRecall);
    return 0;
  }
  throw new Error("usage");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((c) => { process.exitCode = c; }, (e) => {
    console.error(e?.message === "usage" ? "usage: see the header of eval/utility.js" : `error: ${e?.constructor?.name}`);
    process.exitCode = 1;
  });
}
