import { expect, it, onTestFinished } from "bun:test";
import { findRedactProblem, Redactor } from "../src/recordings/redact.js";

const SECRET = 'sk_live/a+b"c=9';

it("default headers are always redacted, and configured ones are added to them", () => {
  const redactor = new Redactor({ headers: ["X-Signature"] });
  expect(
    redactor.headerList([
      ["Authorization", "Bearer abc"],
      ["x-api-key", "abc"],
      ["x-signature", "abc"],
      ["accept", "*/*"],
    ]),
  ).toEqual([
    ["Authorization", "REDACTED"],
    ["x-api-key", "REDACTED"],
    ["x-signature", "REDACTED"],
    ["accept", "*/*"],
  ]);
});

it("set-cookie keeps the cookie name and attributes", () => {
  expect(new Redactor().headerList([["set-cookie", "sid=abc; Path=/; HttpOnly"]])).toEqual([
    ["set-cookie", "sid=REDACTED; Path=/; HttpOnly"],
  ]);
});

it("query names are redacted in URLs, headers and bodies, and URL credentials always are", () => {
  const redactor = new Redactor({ query: ["token"] });
  expect(redactor.url("https://me:pw@a.test/p?a=1&Token=abc")).toBe("https://REDACTED@a.test/p?a=1&Token=REDACTED");
  expect(redactor.headerList([["location", "https://a.test/?token=abc&b=2"]])).toEqual([
    ["location", "https://a.test/?token=REDACTED&b=2"],
  ]);
  expect(redactor.body('{"next":"https://a.test/?a=1&token=abc","mytoken":"x"}')).toBe(
    '{"next":"https://a.test/?a=1&token=REDACTED","mytoken":"x"}',
  );
});

it("fields are redacted at any depth without disturbing the rest of the text", () => {
  const redactor = new Redactor({ fields: ["password", "card"] });
  expect(
    redactor.body(
      '{"id": 12345678901234567890, "u": [{"Password" : "a\\"}b"}], "card": {"n": "}", "x": [1]}, "z": 1.0}',
    ),
  ).toBe('{"id": 12345678901234567890, "u": [{"Password" : "REDACTED"}], "card": "REDACTED", "z": 1.0}');
  expect(redactor.body('{"password":null,"card":42}')).toBe('{"password":null,"card":"REDACTED"}');
  expect(redactor.body('data: {"password":"a"}\n\ndata: {"password":"b"}')).toBe(
    'data: {"password":"REDACTED"}\n\ndata: {"password":"REDACTED"}',
  );
});

it("form and multipart fields are redacted", () => {
  const redactor = new Redactor({ fields: ["password"] });
  expect(redactor.body("a=1&password=x%20y&user%5Bpassword%5D=z", "application/x-www-form-urlencoded")).toBe(
    "a=1&password=REDACTED&user%5Bpassword%5D=REDACTED",
  );
  const multipart =
    '--b\r\ncontent-disposition: form-data; name="password"\r\n\r\nx\r\ny\r\n--b\r\ncontent-disposition: form-data; name="a"\r\n\r\n1\r\n--b--';
  expect(redactor.body(multipart, "multipart/form-data; boundary=b")).toBe(multipart.replace("x\r\ny", "REDACTED"));
});

it("values are found however they are spelled", () => {
  const redactor = new Redactor({ values: { API_KEY: SECRET, UNSET: undefined } });
  const spelled = [
    SECRET,
    JSON.stringify({ a: SECRET }),
    JSON.stringify({ a: SECRET }).replaceAll("/", "\\/"),
    encodeURIComponent(SECRET),
    new URLSearchParams({ a: SECRET }).toString(),
    ...["", "u:", "us:", "usr:"].map((user) => `Basic ${Buffer.from(`${user}${SECRET}:x`).toString("base64")}`),
    Buffer.from(`u:${SECRET}`).toString("base64url"),
  ];
  for (const text of spelled) {
    const redacted = redactor.text(text);
    expect(redacted).toMatch(/REDACTED_API_KEY/);
    expect(redacted).not.toMatch(/sk_live|a\+b|c2tfbGl2/);
  }
  expect(redactor.url(`https://a.test/k/${encodeURIComponent(SECRET)}/z?k=${encodeURIComponent(SECRET)}`)).toBe(
    "https://a.test/k/REDACTED_API_KEY/z?k=REDACTED_API_KEY",
  );
});

it("a listed value gets the plain replacement, and a longer secret wins over one it contains", () => {
  expect(new Redactor({ values: ["abcd", "abcdef"] }).text("abcdef abcd")).toBe("REDACTED REDACTED");
});

it("redacting twice changes nothing", () => {
  const redactor = new Redactor({ query: ["t"], fields: ["p"], values: { K: "secret-1" } });
  const url = redactor.url("https://a.test/secret-1?t=1");
  expect(redactor.url(url)).toBe(url);
  const body = redactor.body('{"p":"x","q":"secret-1"}');
  expect(redactor.body(body)).toBe(body);
});

it("a large body is redacted without exhausting the stack", () => {
  const redactor = new Redactor({ fields: ["p"], values: { K: "secret-1" } });
  const filler = "x".repeat(8_000_000);
  expect(redactor.body(`{"a":"${filler}","p":"y"}`)).toBe(`{"a":"${filler}","p":"REDACTED"}`);
});

it("malformed options are described", () => {
  expect(findRedactProblem({ headers: ["a"], values: { A: undefined, B: "" } })).toBe(undefined);
  expect(findRedactProblem([])!).toMatch(/must be an object/);
  expect(findRedactProblem({ header: ["a"] })!).toMatch(/unknown key "header"/);
  expect(findRedactProblem({ query: "a" })!).toMatch(/query must be an array/);
  expect(findRedactProblem({ values: { A: "abc" } })!).toMatch(/at least 4/);
  expect(() => new Redactor({ values: [1] as unknown as string[] })).toThrow(/must be a string/);
});
