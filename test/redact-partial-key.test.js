import assert from "node:assert/strict";
import test from "node:test";
import { numberedPatch, numberedPatchWithContext } from "../src/diff.js";
import { run } from "../src/index.js";
import { redact, redactToSent } from "../src/redact.js";
import { baseEnv, fakeNet, okReply, silent } from "./helpers.js";

// The key is made up: it is base64-looking text built by a formula, and the markers are joined from parts.
const marker = (word, type = "") => ["-----", word, ` ${type}PRIVATE`, " KEY", "-----"].join("");
const BEGIN = marker("BEGIN");
const END = marker("END");
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const keyLine = (seed, length = 64) => Array.from({ length }, (_, i) => ABC[(seed * 29 + i * 23 + i * i * 7) % 64]).join("");
const BODY = [1, 2, 3, 4].map((n) => keyLine(n));
const LAST = `${keyLine(5, 10)}==`;
const KEY = [...BODY, LAST];
const LABEL = "[REDACTED private key]";

function noKey(text, lines = KEY) {
  for (const line of lines) assert.ok(!text.includes(line.slice(0, 10)), `key line is visible in:\n${text}`);
}
const stays = (text) => assert.deepEqual(redactToSent(text), { sent: text, redactions: 0 });

test("BEGIN without END: the key lines after it are hidden, the code after them stays", () => {
  const r = redact(["a = 1", BEGIN, ...KEY, "b = compute(a)"].join("\n"));
  assert.equal(r.text, `a = 1\n${LABEL}\nb = compute(a)`);
  assert.equal(r.count, 1);
});

test("END without BEGIN: the key lines before it are hidden, the code before them stays", () => {
  const r = redact(["a = compute(1)", ...KEY, END, "b = 2"].join("\n"));
  assert.equal(r.text, `a = compute(1)\n${LABEL}\nb = 2`);
  assert.equal(r.count, 1);
});

for (const [name, sign] of [["added", "+"], ["removed", "-"], ["context", " "]]) {
  test(`both cut forms are hidden in the form that is sent: ${name} lines`, () => {
    const patch = (lines) => numberedPatch(["@@ -7,9 +7,9 @@", ...lines.map((l) => sign + l)].join("\n"));
    const begin = redactToSent(patch(["a = f(1)", BEGIN, ...KEY, "b = f(2)"]));
    const end = redactToSent(patch(["a = f(1)", ...KEY, END, "b = f(2)"]));
    for (const r of [begin, end]) {
      noKey(r.sent);
      assert.equal(r.redactions, 1);
      assert.match(r.sent, /a = f\(1\)/);
      assert.match(r.sent, /b = f\(2\)/);
      assert.ok(r.sent.includes(`${sign}${LABEL}\n`), r.sent);
    }
  });
}

test("a replaced key: old and new lines are hidden although the old key ends with a short line", () => {
  const fresh = [11, 12, 13].map((n) => keyLine(n));
  const rows = [...KEY.map((l) => `-${l}`), ...fresh.map((l) => `+${l}`)];
  noKey(redactToSent(numberedPatch(["@@ -1,6 +1,4 @@", ` ${BEGIN}`, ...rows].join("\n"))).sent, [...KEY, ...fresh]);
  noKey(redactToSent(numberedPatch(["@@ -3,6 +3,4 @@", ...rows, ` ${END}`].join("\n"))).sent, [...KEY, ...fresh]);
});

test("a key that goes on over a hunk header or a context marker is hidden and those lines stay", () => {
  const file = ["x = f(0)", BEGIN, ...KEY.slice(0, 4), "tail = f(1)"];
  const patch = ["@@ -4,2 +4,2 @@", ` ${file[3]}`, `-${keyLine(20)}`, `+${file[4]}`].join("\n");
  const numbered = numberedPatchWithContext(patch, file.join("\n"), 5);
  assert.ok(numbered);
  const { sent, redactions } = redactToSent(numbered);
  noKey(sent, [...KEY.slice(0, 4), keyLine(20)]);
  assert.equal(redactions, 1);
  assert.equal(sent.match(/^\[unchanged lines from the head commit, context only\]$/gm).length, 2);
  assert.equal(sent.match(/^\[end context\]$/gm).length, 2);
  assert.match(sent, /^@@ -4,2 \+4,2 @@$/m);
  assert.match(sent, /x = f\(0\)/);
  assert.match(sent, /tail = f\(1\)/);
});

test("a key line that git copied to the hunk header is hidden", () => {
  const r = redactToSent(numberedPatch([`@@ -20,2 +20,2 @@ ${BODY[0]}`, ` ${BODY[1]}`, `+${LAST}`, ` ${END}`].join("\n")));
  noKey(r.sent);
  assert.ok(r.sent.startsWith(`@@ -20,2 +20,2 @@ ${LABEL}\n`), r.sent);
});

test("key headers are hidden with the key", () => {
  const headers = ["Proc-Type: 4,ENCRYPTED", "DEK-Info: AES-128-CBC,00112233445566778899AABBCCDDEEFF", ""];
  const lines = (list) => list.map((l, i) => `${i + 1}: +${l}`).join("\n");
  const begin = redactToSent(lines([marker("BEGIN", "RSA "), ...headers, ...KEY, "done()"]));
  assert.equal(begin.sent, `1: +${LABEL}\n10: +done()`);
  const end = redactToSent(lines(["start()", ...headers, ...KEY, marker("END", "RSA ")]));
  assert.equal(end.sent, `1: +start()\n2: +${LABEL}`);
});

test("a key written on one line with \\n is hidden", () => {
  for (const nl of ["\\n", "\\\\n", "\\r\\n"]) {
    const begin = redactToSent(`3: +pem = "${[BEGIN, ...KEY].join(nl)}" + rest(1)`);
    noKey(begin.sent);
    assert.match(begin.sent, /^3: \+pem = "\[REDACTED private key\]" \+ rest\(1\)$/);
    const end = redactToSent(`3: +pem = "${[...KEY, END].join(nl)}", rest(1)`);
    noKey(end.sent);
    assert.match(end.sent, /^3: \+pem = "\[REDACTED private key\]", rest\(1\)$/);
  }
});

test("a key as joined strings, in a comment, indented or with spaces for line breaks is hidden", () => {
  const forms = [(l) => `  "${l}\\n" +`, (l) => `    '${l}',`, (l) => `# ${l}`, (l) => `// ${l}`, (l) => `\t\t${l}`, (l) => `${l}\r`, (l) => `b"${l}\\n" \\`];
  for (const form of forms) {
    noKey(redactToSent([BEGIN, ...KEY].map(form).join("\n")).sent);
    noKey(redactToSent([...KEY, END].map(form).join("\n")).sent);
  }
  noKey(redactToSent(`PEM=${[BEGIN, ...KEY].join(" ")}`).sent);
  noKey(redactToSent([...KEY, END].join(" ")).sent);
});

test("narrow key lines are hidden, and the key ends where its string ends", () => {
  const narrow = [31, 32, 33].map((n) => keyLine(n, 20));
  noKey(redact(`k = "${BEGIN}" +\n${narrow.map((l) => `"${l}"`).join(" +\n")}`).text, narrow);
  assert.equal(redact(`k = "${BEGIN}\\n${BODY[0]}", f(1)\nFoo`).text, `k = "${LABEL}", f(1)\nFoo`);
});

test("invisible and fullwidth characters do not end the key", () => {
  const odd = [BODY[0], `${BODY[1].slice(0, 20)}\u200b${BODY[1].slice(20)}`, `\uff21${BODY[2]}`, BODY[3]];
  noKey(redactToSent([BEGIN, ...odd, "f(1)"].join("\n")).sent);
  const r = redactToSent(["f(1)", ...odd, END].join("\n"));
  noKey(r.sent);
  assert.match(r.sent, /^f\(1\)\n/);
});

test("code between a cut key and a whole key stays visible", () => {
  const r = redact([BEGIN, ...KEY, "check(user)", BEGIN, ...KEY, END, "f(2)", ...KEY, END].join("\n"));
  assert.equal(r.text, `${LABEL}\ncheck(user)\n${LABEL}\nf(2)\n${LABEL}`);
  assert.equal(r.count, 3);
});

test("code and prose that only mention a marker stay", () => {
  stays(`12: +if (pem.startsWith("${BEGIN}")) {\n13: +  return parsePrivateKeyFromText(pem);\n14: +}`);
  stays(`12: +const MARK = "${BEGIN}";\n13: +return\n14: +someVeryLongFunctionName(argument);`);
  stays(`const MARKS = [\n  "${BEGIN}",\n  "CERTIFICATE",\n];`);
  stays(`A key file starts with ${BEGIN}\nand\nthen has base64 lines.`);
  stays(`The line ${BEGIN} starts a key file.\n\nUsage\n=====`);
  stays(`${BEGIN}\n\nUsage\n\nRun it.`);
  stays(`The last line is ${END}\nin every file.`);
  stays(`12: +  body(text);\n13: +  return text + "${END}";`);
  stays(`lines.push(\n  Foo\n  "${END}"`);
  stays(`12: +const a = compute(1);\n13: +const MARK = "${END}";`);
  stays(`${BEGIN}\n@@ -9,2 +9,2 @@ function f() {\n9:  const a = f(1);`);
});

test("base64 data that is not next to a marker stays, and so does the middle of a key (known limit)", () => {
  stays(["icon = f(", ...BODY, ")"].join("\n"));
  stays([...BODY, "f(1)", `mark = "${END}"`].join("\n"));
});

// A wide limit: it only fails when the time grows with the square of the input (the old rule needed over 40 s here).
test("many markers without a pair are read in linear time", () => {
  const n = 100_000;
  const started = performance.now();
  for (const line of [BEGIN, END]) assert.equal(redact(`${line}\n`.repeat(n)).count, 0);
  redact(`${BEGIN}\n${"\\".repeat(n)}${" ".repeat(n)}${"\r".repeat(n)}${"\n".repeat(n)}x`);
  redact(`${'"'.repeat(n)}${"/".repeat(n)}${BODY[0]} ${"a ".repeat(n)}${END}`);
  assert.ok(performance.now() - started < 20_000);
});

test("a cut key does not reach the model", async () => {
  const patch = ["@@ -1,1 +1,7 @@", " const a = f(1);", `+${BEGIN}`, ...KEY.map((l) => `+${l}`)].join("\n");
  const net = fakeNet({ files: [{ filename: "a.js", status: "modified", patch }], reply: okReply([]) });
  await run({ env: baseEnv(), fetchImpl: net.fetchImpl, log: silent });
  const sent = net.llmCalls()[0].body.messages[1].content;
  noKey(sent);
  assert.match(sent, /1: {2}const a = f\(1\);\n2: \+\[REDACTED private key\]/);
});
