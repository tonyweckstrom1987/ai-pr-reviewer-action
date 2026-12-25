import assert from "node:assert/strict";
import test from "node:test";
import { redact } from "../src/redact.js";

// Every value here is made up.
function check(cases) {
  for (const [input, expected, count = 1] of cases) {
    const r = redact(input);
    assert.equal(r.text, expected, input);
    assert.equal(r.count, count, `count: ${input}`);
  }
}

test("a quoted value with a space, comma or semicolon is hidden as a whole", () => {
  check([
    ['password = "correct horse battery"', 'password = "[REDACTED]"'],
    ['secret: "abcdef,ghij1234"', 'secret: "[REDACTED]"'],
    ['token = "abc; def; ghi"', 'token = "[REDACTED]"'],
    ['pwd = "ab cd ef"', 'pwd = "[REDACTED]"'],
    ['password = "correcthorsebattery"', 'password = "[REDACTED]"'],
  ]);
});

test("JSON, YAML and code forms, with both quote characters", () => {
  check([
    ['  "password": "my pass phrase 99",', '  "password": "[REDACTED]",'],
    ["{'api_key': 'one two three', 'n': 1}", "{'api_key': '[REDACTED]', 'n': 1}"],
    ["db_password: 'my pass, phrase' # note", "db_password: '[REDACTED]' # note"],
    ['const clientSecret = "one two three";', 'const clientSecret = "[REDACTED]";'],
    ['connect({ password: "one two three", port: 1 })', 'connect({ password: "[REDACTED]", port: 1 })'],
    [`password = "it's a long one"`, 'password = "[REDACTED]"'],
    [`password = 'say "hello" twice'`, "password = '[REDACTED]'"],
  ]);
});

test("a backslash-escaped quote does not end the value, an escaped backslash does not protect the quote", () => {
  check([
    [String.raw`password = "one \"two\" three"; next()`, 'password = "[REDACTED]"; next()'],
    [String.raw`password = 'it\'s a secret'; next()`, "password = '[REDACTED]'; next()"],
    [String.raw`password = "one two\\"; next("x")`, 'password = "[REDACTED]"; next("x")'],
  ]);
});

test("without a closing quote the rest of the line is hidden, never the next line", () => {
  check([
    ['password = "correct horse battery\nnext line', 'password = "[REDACTED]\nnext line'],
    ['password = "correct horse battery\r\nnext "line"', 'password = "[REDACTED]\r\nnext "line"'],
    ['password = "correct horse battery\\\nnext "line"', 'password = "[REDACTED]\nnext "line"'],
    // The last quote is escaped (or a raw string ends in a backslash): this was hidden before and must stay so.
    [String.raw`password = "abcdefgh\"`, 'password = "[REDACTED]'],
  ]);
});

test("two secrets on one line are both hidden and counted", () => {
  check([
    ['{"password": "one two three", "token": "four, five"}', '{"password": "[REDACTED]", "token": "[REDACTED]"}', 2],
    [`password='one two three' token=abcdef123`, "password='[REDACTED]' token=[REDACTED]", 2],
    ['user="bob smith" secret="one two three"', 'user="bob smith" secret="[REDACTED]"'],
    ['secret="one token=abcdef123 two"', 'secret="[REDACTED]"'],
  ]);
});

test("a name that starts inside a hidden value does not make the search skip the next secret", () => {
  check([
    ['token="password:token=\npassword:\ntoken=abcdefgh', 'token="[REDACTED]\n[REDACTED]\n[REDACTED]', 3],
  ]);
  const r = redact("token='a,token=token=\npassword:\"abcdefgh\"");
  assert.ok(!r.text.includes("abcdefgh"), r.text);
});

test("fields without a secret name and values under six characters stay", () => {
  for (const line of [
    'title = "correct horse battery"',
    '"description": "one, two; three",',
    "name: 'it is a name'",
    'password = "a b"',
    'password = ""',
    "password = '' + other",
  ]) {
    assert.deepEqual(redact(line), { text: line, count: 0 }, line);
  }
});

test("unquoted values are read as before", () => {
  check([
    ["password = correct horse battery", "password = [REDACTED] horse battery"],
    ["a.key = b.key = c.value1", "a.key = b.key = [REDACTED]"],
    ["a.key = b1234.key = c.value1", "a.key = [REDACTED] = c.value1"],
    ["user=bob&token=abcdef123", "user=bob&token=[REDACTED]"],
  ]);
});

test("a value that is already hidden is not counted twice", () => {
  const github = "gh" + "p_" + "a1B2".repeat(9);
  const bearer = "abcdefghij" + "0123456789xyz";
  check([
    [`token = "${github}"`, 'token = "[REDACTED github token]"'],
    [`token = "Bearer ${bearer}"`, 'token = "Bearer [REDACTED]"'],
  ]);
  const once = redact('password = "correct horse battery"');
  assert.deepEqual(redact(once.text), { text: once.text, count: 0 });
});

test("text that only starts with the marker is still hidden", () => {
  check([['password = "[REDACTED] correct horse"', 'password = "[REDACTED]"']]);
});

test("a quote that ends a message is not read as the start of a value", () => {
  for (const line of [
    'log("password: " + user.name + " was changed");',
    'print("Missing token: ", name, "in config")',
    `throw new Error('Unknown key: ' + key + ' in file');`,
  ]) {
    assert.deepEqual(redact(line), { text: line, count: 0 }, line);
  }
  check([
    ['f("password: " + a, "b"); apiKey = "abcdefgh"', 'f("password: " + a, "b"); apiKey = "[REDACTED]"'],
    // An apostrophe in prose must not make the quote of a real value look like an ending one.
    ["# don't commit password='one two three'", "# don't commit password='[REDACTED]'"],
    ["# don't commit; password: 'one two three'", "# don't commit; password: '[REDACTED]'"],
  ]);
});

test("known price: a label under a secret name is hidden too", () => {
  check([['password: "Enter your password"', 'password: "[REDACTED]"']]);
});

test("hostile quoted input is read in linear time", () => {
  const N = 300_000;
  const fill = (s) => s.repeat(Math.ceil(N / s.length));
  const inputs = {
    "opening quotes, never closed": fill(`key="'`),
    "alternating opening quotes": fill(`key="key='`),
    "short values": fill(`key="" `),
    "backslash run": `key="${"\\".repeat(N)}`,
    "escaped openings": fill(String.raw`key="\" `),
    "nested names in one value": `key="${fill("key= ")}`,
    "closing quotes": `"${fill(`key: ' `)}`,
  };
  for (const [name, input] of Object.entries(inputs)) {
    const start = process.hrtime.bigint();
    redact(input);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 2000, `${name}: ${ms.toFixed(0)} ms`);
  }
});
