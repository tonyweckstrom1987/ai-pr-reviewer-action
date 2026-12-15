import assert from "node:assert/strict";
import test from "node:test";
import { client, GitHubError } from "../src/github.js";
import { chat, LLMError } from "../src/llm.js";
import { MAX_COMMENT_PAGES, MAX_FILES_LISTED, TIMEOUT_MS } from "../src/limits.js";
import { json } from "./helpers.js";

const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
const llmArgs = (fetchImpl, over = {}) => ({ baseUrl: "https://llm.example/v1", apiKey: "k", model: "m", system: "S", user: "U", maxOutputTokens: 10, fetchImpl, ...over });
const reply = (data) => async () => json(data);

test("github: a non-array reply to either listing is a bad reply", async () => {
  const gh = client({ token: "t", fetchImpl: async () => json({ message: "oops" }) });
  await assert.rejects(gh.listFiles("o", "r", 1), (e) => e instanceof GitHubError && e.code === "github_bad_reply");
  await assert.rejects(gh.listBotComments("o", "r", 1), (e) => e instanceof GitHubError && e.code === "github_bad_reply");
});

test("github: a hung request is aborted and reported as a timeout, not as a network error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gh = client({ token: "t", fetchImpl: hang });
  const p = assert.rejects(gh.listFiles("o", "r", 1), (e) => e.code === "github_timeout");
  t.mock.timers.tick(TIMEOUT_MS);
  await p;
});

test("github: an unparseable success body is a network error", async () => {
  const gh = client({ token: "t", fetchImpl: async () => new Response("not json", { status: 200 }) });
  await assert.rejects(gh.listFiles("o", "r", 1), (e) => e.code === "github_network");
});

test("github: http is allowed for localhost and 127.0.0.1 only, and trailing slashes in the API URL are trimmed", async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return json([]); };
  for (const apiUrl of ["http://localhost:8080/", "http://127.0.0.1:8080"]) {
    await client({ token: "t", apiUrl, fetchImpl }).listFiles("o", "r", 1);
  }
  assert.ok(urls[0].startsWith("http://localhost:8080/repos/o/r/pulls/1/files"));
  assert.ok(urls[1].startsWith("http://127.0.0.1:8080/repos/o/r/pulls/1/files"));
  assert.throws(() => client({ token: "t", apiUrl: "http://example.com" }), (e) => e.code === "github_api_must_be_https");
});

test("github: listFiles stops at a short page without asking for more", async () => {
  const pages = [];
  const gh = client({ token: "t", fetchImpl: async (url) => { const page = Number(new URL(url).searchParams.get("page")); pages.push(page); return json(Array.from({ length: page === 2 ? 1 : 100 }, () => ({}))); } });
  const r = await gh.listFiles("o", "r", 1);
  assert.equal(r.files.length, 101);
  assert.equal(r.truncated, false);
  assert.deepEqual(pages, [1, 2]);
});

test("github: listFiles stops at the page cap and reports truncation", async () => {
  const pages = [];
  const gh = client({ token: "t", fetchImpl: async (url) => { pages.push(url); return json(Array.from({ length: 100 }, () => ({}))); } });
  const r = await gh.listFiles("o", "r", 1);
  assert.equal(r.files.length, MAX_FILES_LISTED);
  assert.equal(r.truncated, true);
  assert.equal(pages.length, Math.ceil(MAX_FILES_LISTED / 100));
});

test("github: listBotComments pages through full pages and stops at the page cap", async () => {
  const full = (page) => Array.from({ length: 100 }, (_, i) => ({ id: page * 1000 + i, user: { type: "Bot", login: "github-actions[bot]" } }));
  const pages = [];
  const gh = client({ token: "t", fetchImpl: async (url) => { const page = Number(new URL(url).searchParams.get("page")); pages.push(page); return json(full(page)); } });
  const all = await gh.listBotComments("o", "r", 1);
  assert.deepEqual(pages, Array.from({ length: MAX_COMMENT_PAGES }, (_, i) => i + 1));
  assert.equal(all.length, MAX_COMMENT_PAGES * 100);

  const pages2 = [];
  const gh2 = client({ token: "t", fetchImpl: async (url) => { const page = Number(new URL(url).searchParams.get("page")); pages2.push(page); return json(page === 2 ? full(2).slice(0, 5) : full(page)); } });
  assert.equal((await gh2.listBotComments("o", "r", 1)).length, 105);
  assert.deepEqual(pages2, [1, 2]);
});

test("llm: replies without usable content are empty replies", async () => {
  const bad = [null, {}, { choices: [] }, { choices: [{}] }, { choices: [{ message: {} }] }, { choices: [{ message: { content: 42 } }] }, { choices: [{ message: { content: null } }] }];
  for (const data of bad) {
    await assert.rejects(chat(llmArgs(reply(data))), (e) => e instanceof LLMError && e.code === "llm_empty_reply", JSON.stringify(data));
  }
});

test("llm: usage is reported only when both token counts are finite numbers", async () => {
  const withUsage = (usage) => reply({ choices: [{ message: { content: "hi" } }], usage });
  assert.deepEqual((await chat(llmArgs(withUsage({ prompt_tokens: 3, completion_tokens: 0 })))).usage, { input: 3, output: 0 });
  for (const usage of [{ prompt_tokens: 3 }, { completion_tokens: 4 }, { prompt_tokens: "3", completion_tokens: 4 }, { prompt_tokens: null, completion_tokens: 4 }, {}, null]) {
    assert.equal((await chat(llmArgs(withUsage(usage)))).usage, null, JSON.stringify(usage));
  }
});

test("llm: a hung fetch is aborted by the timeout and reported as llm_timeout", async () => {
  await assert.rejects(chat(llmArgs(hang, { timeoutMs: 20 })), (e) => e instanceof LLMError && e.code === "llm_timeout");
});

test("llm: a fetch failure that is not a timeout is llm_network, and a bad base URL fails before any request", async () => {
  await assert.rejects(chat(llmArgs(async () => { throw new Error("down"); })), (e) => e.code === "llm_network");
  let called = false;
  await assert.rejects(chat(llmArgs(async () => { called = true; return json({}); }, { baseUrl: "http://x.example/v1" })), (e) => e.code === "llm_base_url_must_be_https");
  assert.equal(called, false);
});
