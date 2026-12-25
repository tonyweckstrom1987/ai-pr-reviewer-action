// Remove secret-looking strings from diff text BEFORE it leaves the runner. Best effort, not a guarantee:
// regexes miss formats. It is a second line of defence; the first is that the Action never checks out PR code.
const RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED private key]"],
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
const PREFIX = /\b([A-Za-z0-9_]+)(["']?)(\s*[:=]\s*)(["']?)/g;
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

// End of a quoted value: the next `q` on the same line that is not escaped with a backslash. Without one, the rest
// of the line is the value. A plain loop, because a regex would need a backtracking stack as long as the line.
function quotedEnd(input, start, q) {
  let i = start;
  for (; i < input.length; i += 1) {
    const c = input[i];
    if (c === q || c === "\n" || c === "\r") break;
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
// began inside a hidden value.
// Linear: a name inside a hidden value is skipped without reading, and an opening quote always ends the search
// of an earlier one of the same kind, so at most one search per quote character runs to the end of a line.
function redactAssignments(input, onHit) {
  let out = "";
  let last = 0;
  const openQuoteAt = quoteTracker(input);
  PREFIX.lastIndex = 0;
  let m;
  while ((m = PREFIX.exec(input)) !== null) {
    const [prefix, name, , , q] = m;
    const start = m.index + prefix.length;
    if (start < last || !SECRET_WORD.test(name)) continue;
    let end;
    if (q && !(openQuoteAt(start - 1) === q && AFTER_STRING.test(input[start] ?? ""))) {
      end = quotedEnd(input, start, q);
      if (end - start < MIN_VALUE || ALREADY_HIDDEN.test(input.slice(start, end))) continue;
    } else {
      VALUE.lastIndex = start;
      const v = VALUE.exec(input);
      if (!v || v[0].startsWith("[REDACTED")) continue;
      end = start + v[0].length;
      if (q && input[end] !== q) continue;
      if (m.index >= last) PREFIX.lastIndex = end + q.length;
    }
    onHit();
    out += `${input.slice(last, start)}[REDACTED]`;
    last = end;
  }
  return out + input.slice(last);
}

/** @returns {{text: string, count: number}} */
export function redact(text) {
  let count = 0;
  let out = String(text);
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
