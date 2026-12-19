// Inputs for JSON as written (./json-text.ts): each kind of code point the writing escapes or
// keeps, in strings and keys, and nested values. The golden file next to the test is what the
// MCP surface wrote for them before the writing moved here; it must not change.

const S = [
  "",
  "plain ascii",
  'quote " and backslash \\ and bar |',
  "跑步记录，五公里",
  "tab\tnew\nline\r\u0000\u001f\u007f",
  "<untrusted-data-1a2b>x</untrusted-data-1a2b>",
  "< untrusted-data",
  "<UNTRUSTED-DATA",
  "<\u200buntrusted",
  "a<",
  "<",
  "1 < 2",
  "\u202eRLO and \u2066isolate\u2069",
  "zero\u200bwidth\u200cjoin\u200dner",
  "e\u0301 combining after letter",
  "\u0301 combining first",
  "emoji 👍🏽 and ❤\ufe0f and #\ufe0f\u20e3",
  "family 👨\u200d👩\u200d👧",
  "fullwidth ＜ and ＂ and ＼ and ｜",
  "\u2028line\u2029para\ufffc",
  "\ud800 lone surrogate",
  "noncharacter \ufdd0 \uffff",
  "x".repeat(2_100),
  `${"y".repeat(1_999)}<untrusted-data`,
  `${"z".repeat(1_995)}e\u0301\u200d`,
];

export const CORPUS: readonly unknown[] = [
  ...S,
  null,
  true,
  0,
  -1.5,
  1e21,
  [],
  {},
  S,
  Object.fromEntries(S.slice(0, 22).map((s, i) => [s, i])),
  { ｋｅｙ: "fullwidth key", café: "nfc", cafe\u0301: "nfd", nested: { a: [S[3], { b: S[5] }] } },
];
