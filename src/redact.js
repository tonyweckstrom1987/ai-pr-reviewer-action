import { normalize, sentText } from "./prompt.js";

// Remove secret-looking strings from diff text BEFORE it leaves the runner. Best effort, not a guarantee:
// regexes miss formats. It is a second line of defence; the first is that the Action never checks out PR code.
const RULES = [
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g, "[REDACTED github token]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED github token]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED api key]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED aws key id]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED slack token]"],
  [/\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, "[REDACTED bot token]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED jwt]"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi, "Bearer [REDACTED]"],
  // Stripe secret (sk_) and restricted (rk_) keys. Publishable pk_ keys are public by design and stay.
  [/\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g, "[REDACTED stripe key]"],
  [/\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, "[REDACTED google api key]"],
  // `scheme://user:password@host`: only the password is replaced, so the reviewer still sees user and host.
  // Every part is bounded and none of them can cross `/`, `@` or whitespace, so the scan stays linear.
  [/\b([A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/[^\s:@/]{0,256}:)[^\s@/]{1,256}@/g, (_m, userPart) => `${userPart}[REDACTED]@`],
];
// `Basic <base64>` is redacted only when the token decodes to printable `user:password`. Then the word "basic"
// in prose ("Basic authentication") stays, because such words are not valid base64 of a `user:password` pair.
const BASIC = /\b(Basic\s+)([A-Za-z0-9+/]{8,1024}={0,2})(?![A-Za-z0-9+/=])/gi;

function looksLikeBasicCredentials(b64) {
  if (b64.length % 4 !== 0) return false;
  const decoded = Buffer.from(b64, "base64").toString("latin1");
  return decoded.includes(":") && /^[\x20-\x7e]+$/.test(decoded);
}
// Assignments are found in two linear steps. PREFIX matches only `name<quote?><sep><quote?>` and the callback
// checks the name against SECRET_WORD. Only for secret names is the value read (quotedEnd for a quoted value,
// otherwise VALUE, sticky), so a non-secret
// name never swallows a later secret assignment (`user=bob&token=abcdef123`). Putting the keyword inside one
// regex between two [A-Za-z0-9_]* runs backtracks quadratically on long key-like words.
// An opening quote may have a string prefix (`b"`, `rb'`, `F"`). Both quotes may be escaped with backslashes, as in
// JSON inside a string (`{\"password\": \"...\"}`). Both additions are bounded.
const PREFIX = /\b([A-Za-z0-9_]+)(?:(\\{0,7})["'])?\s*[:=]\s*(?:([bBrRfFuU]{1,2}(?=["']))?(\\{0,7})(["']))?/g;
// A `;` belongs to the value when another value character follows it, unless an assignment starts inside the
// text after it. PREFIX finds a name at any word boundary, so the lookahead does the same: from the `;` it skips
// up to the next terminator (whitespace, quote, `,`, `;`, `=` or `:`), then needs a name character, an optional
// quote, optional spaces and a separator (`db.password=`, `my-password:`, `-password=`). Then the `;` ends the
// value, so the next assignment is still found by PREFIX and checked. A trailing `;` stays outside. The skip
// stops at the next `;`, so the scan stays linear.
const VALUE = /(?:[^\s"',;]|;(?=[^\s"',;])(?![^\s"',;=:]*[A-Za-z0-9_]["']?\s*[:=])){6,}/y;
const SECRET_WORD = /key|token|secret|password|passwd|pwd/i;

// A quoted value that an earlier rule has already hidden as a whole. It keeps its label and is not counted again.
const ALREADY_HIDDEN = /^(?:(?:Bearer|Basic)\s+)?\[REDACTED[^\]]*\]$/i;
const MIN_VALUE = 6; // the same minimum length as in VALUE

// End of a quoted value on the same line, or the end of the line when the quote is not closed. `depth` is the number
// of backslashes in front of the opening quote. At that depth an escaped backslash is 2 * (depth + 1) characters, so
// the rest of the division tells whether a quote ends the value (at most `depth`) or belongs to it (more).
// A plain loop, because a regex would need a backtracking stack as long as the line.
function quotedEnd(input, start, q, depth) {
  let run = 0; // backslashes just before position i
  let i = start;
  for (; i < input.length; i += 1) {
    const c = input[i];
    if (c === "\n" || c === "\r") break;
    if (c === q && run % (2 * depth + 2) <= depth) return i - (run % (2 * depth + 2));
    run = c === "\\" ? run + 1 : 0;
  }
  return i;
}

// The same for a value in triple quotes. Only its first line is hidden when it goes on to the next line.
function tripleEnd(input, start, q) {
  let i = start;
  for (; i < input.length; i += 1) {
    const c = input[i];
    if (c === "\n" || c === "\r" || (c === q && input[i + 1] === q && input[i + 2] === q)) break;
    if (c === "\\" && i + 1 < input.length && input[i + 1] !== "\n" && input[i + 1] !== "\r") i += 1;
  }
  return i;
}

// Tells which quote is open just before a position, counted from the start of its line. Positions must not
// decrease between calls, so the input is walked once.
function quoteTracker(input) {
  let pos = 0;
  let open = "";
  return (until) => {
    for (; pos < until; pos += 1) {
      const c = input[pos];
      if (c === "\n" || c === "\r") open = "";
      else if (open && c === "\\" && input[pos + 1] !== "\n" && input[pos + 1] !== "\r") pos += 1;
      else if (open ? c === open : c === '"' || c === "'") open = open ? "" : c;
    }
    return open;
  };
}
// In `log("password: " + name + " changed")` the quote after the name ends a string. Both signs are required (the
// quote is open already, and code follows it), because an apostrophe in prose also looks like an open quote.
const AFTER_STRING = /[\s,;)\]}+.]/;

// After a hidden quoted value the search goes on from the start of that value, so a quote that was read wrongly
// cannot make it skip a later assignment. After an unquoted value it goes on from the end, unless its name
// began inside a hidden value or the match has escaped quotes or a string prefix.
// A quoted value that begins inside a hidden value but ends after it makes the hidden part longer.
// Linear: an opening quote always ends the search of an earlier one of the same kind (character, depth, triple or
// not), so every character is read at most once per kind, and the number of kinds is fixed.
function redactAssignments(input, onHit) {
  let out = "";
  let last = 0;
  const openQuoteAt = quoteTracker(input);
  PREFIX.lastIndex = 0;
  let m;
  while ((m = PREFIX.exec(input)) !== null) {
    const [prefix, name, nameEscapes, letters, escapes = "", q = ""] = m;
    let start = m.index + prefix.length;
    if (!SECRET_WORD.test(name)) continue;
    let end;
    if (q && (escapes || !(openQuoteAt(start - 1) === q && AFTER_STRING.test(input[start] ?? "")))) {
      if (!escapes && input[start] === q && input[start + 1] === q) {
        start += 2;
        end = tripleEnd(input, start, q);
      } else end = quotedEnd(input, start, q, escapes.length);
      if (end - start < MIN_VALUE || ALREADY_HIDDEN.test(input.slice(start, end))) continue;
      if (start < last) {
        last = Math.max(last, end);
        continue;
      }
    } else {
      if (start < last) continue;
      VALUE.lastIndex = start;
      const v = VALUE.exec(input);
      if (!v || v[0].startsWith("[REDACTED")) continue;
      end = start + v[0].length;
      if (q && input[end] !== q) continue;
      if (m.index >= last && !nameEscapes && !letters) PREFIX.lastIndex = end + q.length;
    }
    onHit();
    out += `${input.slice(last, start)}[REDACTED]`;
    last = end;
  }
  return out + input.slice(last);
}

// Private keys are found without a regex over the whole block, because a diff often shows only one end of a key.
// The text is split into pieces at line breaks (real or written as `\n`) and at the BEGIN and END markers.
const KEY_LABEL = "[REDACTED private key]";
const KEY_SPLIT =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----)|(-----END [A-Z ]*PRIVATE KEY-----)|(?:\\{1,8}r)?\\{1,8}n|\r*\n|\r+|[\v\f\u0085\u2028\u2029]/g;
// What numberedPatch() or the diff puts in front of a line: `12: +`, `12:  `, `   -`, `+`, `-`.
const LINE_START = /^\s*(?:\d+: ?)?[+-]?\s*/;
// A comment sign, a string prefix and an opening quote in front of a key line.
const KEY_OPEN = /^(?:(?:\/\/+|#+|\*+|>+)\s+)?(?:[bBrRfFuU]{1,2}(?=["'`]))?\\*["'`]?/;
// What may follow a key line: spaces, a closing quote with `,` `;` `+` `)`, or a line continuation.
const KEY_CLOSE = /^\s*(?:\\*["'`][\s,;+)\\]*|\\\s*)?$/;
const EMPTY_LINE = /^(?:\/\/+|#+|\*+|>+)?\s*$/; // empty, or only a comment sign
const KEY_HEADER = /^(?:Proc-Type|DEK-Info|Key-Info|Content-Domain):/;
const ONLY_QUOTES = /^(?:[bBrRfFuU]{1,2}(?=["'`]))?[\s"'`+,\\]+$/; // the rest of `"...\n" +` after the line break
// Lines of the prompt format, not of the file. They stay, and a key may go on after them. Git may copy a key line to
// the end of a hunk header.
const HUNK_LINE = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@ ?/;
const CONTEXT_LINE = /^\[(?:unchanged lines from the head commit, context only|end context)\]$/;
const LONG = 16; // a base64 word of this length next to a marker is always taken as key content

/** End of the base64 words at the start of `s`, or -1. All but the last must be long; the last too, unless shortOk. */
function keyWordsEnd(s, shortOk) {
  const word = /([A-Za-z0-9+/]+={0,2})( *)/y;
  let end = -1;
  let m;
  while ((m = word.exec(s)) !== null) {
    // Lower-case letters only: an ordinary word such as `return`.
    if (!/[^a-z]/.test(m[1]) || (m[1].length < LONG && !shortOk)) break;
    end = m.index + m[1].length;
    if (m[1].length < LONG) break;
    shortOk = true; // the last line of a key is short
  }
  return end;
}

/**
 * Tells what one piece next to a marker is: "blank", "quotes", "frame" (a line of the prompt format), "key" or "other".
 * from and to give the part to hide. `last` means that the key ends (or begins) inside the piece.
 */
function keyPiece(raw, step, shortOk) {
  // An invisible or a compatibility character must not end the key: redactToSent() normalizes only after this.
  const s = normalize(raw);
  const key = (from, to, last = false) =>
    s === raw ? { kind: "key", from, to, last } : { kind: "key", from: LINE_START.exec(raw)[0].length, to: raw.length, last };
  const hunk = HUNK_LINE.exec(s);
  if (hunk) {
    const from = hunk[0].length;
    const end = keyWordsEnd(s.slice(from), shortOk);
    const whole = end > 0 && KEY_CLOSE.test(s.slice(from + end));
    return whole ? { ...key(from, from + end), kind: "frame", from: s === raw ? from : 0 } : { kind: "frame" };
  }
  if (CONTEXT_LINE.test(s)) return { kind: "frame" };
  const lineStart = LINE_START.exec(s)[0].length;
  const line = s.slice(lineStart);
  if (EMPTY_LINE.test(line)) return { kind: "blank" };
  if (ONLY_QUOTES.test(line)) return { kind: "quotes" };
  if (KEY_HEADER.test(line)) return key(lineStart, s.length);
  const open = KEY_OPEN.exec(line)[0].length;
  const end = keyWordsEnd(line.slice(open), shortOk);
  if (end > 0) {
    const rest = line.slice(open + end);
    if (KEY_CLOSE.test(rest)) return key(lineStart + open, lineStart + open + end);
    // `MIIE...", other code`: the string ends here
    if (step > 0 && /^\\*["'`]/.test(rest)) return key(lineStart + open, lineStart + open + end, true);
  }
  if (step < 0) {
    // `const k = "MIIE...`: the string begins here
    const quote = Math.max(s.lastIndexOf('"'), s.lastIndexOf("'"), s.lastIndexOf("`"));
    const tail = s.slice(quote + 1);
    if (quote >= 0 && keyWordsEnd(tail, false) === tail.length) return key(quote + 1, s.length, true);
  }
  return { kind: "other" };
}

/**
 * Hides private keys. A block with both markers is hidden as a whole. When only one marker is visible, the key lines
 * next to it are hidden up to the first line that is not key content; a marker with no key lines next to it stays.
 * The middle of a key without either marker is not recognised: it looks like any other base64 data.
 * Linear: every piece lies between two markers and is read for one of them only.
 */
function redactPrivateKeys(input, onHit) {
  const pieces = []; // text pieces and markers; there is always a text piece, maybe empty, on both sides of a marker
  let pos = 0;
  for (const m of input.matchAll(KEY_SPLIT)) {
    pieces.push({ start: pos, end: m.index });
    pos = m.index + m[0].length;
    if (m[1] || m[2]) pieces.push({ start: m.index, end: pos, marker: m[1] ? "begin" : "end" });
  }
  pieces.push({ start: pos, end: input.length });

  // Key lines next to the marker at index i, as ranges. Ranges are joined, except over a line of the prompt format.
  const nextTo = (i, step) => {
    const ranges = [{ start: pieces[i].start, end: pieces[i].end }];
    let found = false;
    let joined = true;
    let shortOk = true;
    let skipped = false;
    for (let j = i + step; j >= 0 && j < pieces.length && !pieces[j].marker; j += step) {
      const { start, end } = pieces[j];
      const raw = input.slice(start, end);
      const sameLine = j === i + step;
      const piece = keyPiece(raw, step, shortOk && !sameLine);
      if (piece.kind === "other") {
        // `"Zg==\n" +` above a quoted END marker: a short line is hidden only if a long key line comes before it.
        if (step > 0 || found || skipped || keyPiece(raw, step, true).kind !== "key") break;
        skipped = true;
        continue;
      }
      // A short word is taken as key content only right after a key line or a marker that is alone on its line.
      if (sameLine ? piece.kind !== "blank" : piece.kind === "blank") shortOk = false;
      if (piece.kind === "frame") joined = false;
      if (piece.to === undefined) continue;
      found = true;
      shortOk = true;
      const range = { start: start + piece.from, end: start + piece.to };
      if (joined) {
        const near = ranges.at(-1);
        near.start = Math.min(near.start, range.start);
        near.end = Math.max(near.end, range.end);
      } else ranges.push(range);
      joined = piece.kind !== "frame";
      if (piece.last) break;
    }
    if (!found) return [];
    return step > 0 ? ranges : ranges.reverse();
  };

  const markers = pieces.flatMap((p, i) => (p.marker ? [i] : []));
  let out = "";
  let last = 0;
  for (let k = 0; k < markers.length; k += 1) {
    const i = markers[k];
    let ranges;
    if (pieces[i].marker === "end") ranges = nextTo(i, -1);
    else if (k + 1 < markers.length && pieces[markers[k + 1]].marker === "end") {
      k += 1;
      ranges = [{ start: pieces[i].start, end: pieces[markers[k]].end }];
    } else ranges = nextTo(i, 1);
    if (ranges.length) onHit();
    for (const r of ranges) {
      out += input.slice(last, r.start) + KEY_LABEL;
      last = r.end;
    }
  }
  return out + input.slice(last);
}

/** @returns {{text: string, count: number}} */
export function redact(text) {
  let count = 0;
  let out = redactPrivateKeys(String(text), () => {
    count += 1;
  });
  for (const [re, label] of RULES) {
    out = out.replace(re, (...match) => {
      count += 1;
      return typeof label === "function" ? label(...match) : label;
    });
  }
  out = out.replace(BASIC, (whole, prefix, b64) => {
    if (!looksLikeBasicCredentials(b64)) return whole;
    count += 1;
    return `${prefix}[REDACTED]`;
  });
  out = redactAssignments(out, () => {
    count += 1;
  });
  return { text: out, count };
}

// What is left of a secret when an invisible or a compatibility character (fullwidth letters etc.) ended the match in
// the raw text: such a character right after a label, and the rest of that word.
const TAIL = /(\[REDACTED(?: [a-z ]{1,20})?\])([[\S\ufeff]--["',;]]+)/gv;
const joinsWord = (c) => c > "\x7f" && /^[\w.~+/=-]*$/.test(normalize(c));

/**
 * Redacts a file body and returns the exact text to send. sentText() removes invisible characters and applies NFKC,
 * so a secret can be broken in the raw text and whole in the sent text. The raw text is redacted first, because
 * normalization can also hide a secret from the rules (it can join a word to a key or add a space to a value).
 * When normalization changed something, the result is redacted again.
 * @returns {{sent: string, redactions: number}}
 */
export function redactToSent(text) {
  const raw = redact(text);
  const whole = raw.text.replace(TAIL, (all, label, tail) => (joinsWord(String.fromCodePoint(tail.codePointAt(0))) ? label : all));
  const normalized = sentText(whole);
  if (normalized === raw.text) return { sent: normalized, redactions: raw.count };
  const again = redact(normalized);
  return { sent: sentText(again.text), redactions: raw.count + again.count };
}
