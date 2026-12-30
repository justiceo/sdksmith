import { beforeAll, describe, expect, it } from "bun:test";
import { constants, createHash, createHmac, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { join } from "node:path";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";
import { compileGenerated, generated } from "./generated.js";

interface Verdict {
  verdict: string;
  principal?: unknown;
  scopes?: string[];
  status?: number;
}
type Verifier = (args: Record<string, unknown>) => Promise<Verdict>;
type Claims = Record<string, unknown>;
interface CookieOptions {
  name: string;
  secret: string | string[];
  now?: () => number;
}
interface WebhookOptions {
  secret: string | string[];
  tolerance?: number;
  now?: () => number;
}
interface AuthModule {
  credentialVerifier(find: (credential: string) => unknown): Verifier;
  apiKeyVerifier(keys: { key: string; principal: unknown; scopes?: string[] }[]): Verifier;
  basicVerifier(find: (credentials: { username: string; password: string }) => unknown): Verifier;
  cookieVerifier(options: {
    secret: string | string[];
    find: (value: string) => unknown;
    now?: () => number;
  }): Verifier;
  jwtVerifier(options: Record<string, unknown>, find?: (claims: Claims) => unknown): Verifier;
  jwtReader(options: Record<string, unknown>): (token: string) => Promise<Claims | undefined>;
  signCookie(options: CookieOptions & { value: string; maxAge: number }): Promise<string>;
  verifyCookie(options: CookieOptions & { cookie: string }): Promise<string | undefined>;
  verifySignature(options: {
    payload: string | Uint8Array;
    signature: string;
    secret: string | string[];
    encoding?: "hex" | "base64";
  }): Promise<boolean>;
  verifyWebhook(
    options: WebhookOptions & { headers: Headers | Record<string, unknown>; payload: string | Uint8Array },
  ): Promise<{ id: string; timestamp: number } | undefined>;
  webhookVerifier(options: WebhookOptions): Verifier;
  constantTimeEqual(left: string, right: string): Promise<boolean>;
  hashKey(key: string): Promise<string>;
  decodeBasic(credential: string): { username: string; password: string } | undefined;
}

let document: unknown;
let auth: AuthModule;

beforeAll(async () => {
  document = await loadOpenApiDocument(join("test", "fixtures", "secured", "openapi.yaml"));
  auth = await generated(document, { includeServerAuth: true, outputMode: "multiFile" }, "api/server-auth.ts");
});

const scheme = { type: "http", scheme: "bearer" };
const session = { type: "apiKey", in: "cookie", name: "sid" };
const rejected = { verdict: "reject", status: 401 };

function basic(text: string) {
  return Buffer.from(text).toString("base64");
}

describe("api/server-auth.ts", () => {
  it("comes with the server, and imports its types from wherever that is", () => {
    const outputs = (options: object) => convertOpenApiToZod(document, options).outputs;
    const multi = outputs({ includeServerAuth: true });
    expect(multi.map(({ path }) => path)).toContain("api/server.ts");
    expect(multi.find(({ path }) => path === "api/server-auth.ts")?.contents).toContain('from "./server"');

    const single = outputs({ includeServerAuth: true, outputMode: "singleFile", outputFileName: "gen/api.ts" });
    expect(single.map(({ path }) => path)).toEqual(["gen/api.ts", "gen/server-auth.ts"]);
    expect(single[1]!.contents).toContain('from "./api"');
    expect(outputs({ includeServer: true }).map(({ path }) => path)).not.toContain("api/server-auth.ts");
  });

  it("gives handlers the principals its verifiers accept, by type", async () => {
    const usage = `import { accept, createServer, skip, type ServerHandlers, type ServerSecurity } from "./api/server";
import { apiKeyVerifier, cookieVerifier, credentialVerifier, hashKey, jwtScopes, jwtVerifier, verifySignature, verifyWebhook, webhookVerifier } from "./api/server-auth";
type App = { user(id: string): Promise<{ id: string } | undefined> };
const security = {
  bearer: jwtVerifier({ issuer: "i", audience: "a", jwksUrl: "https://i/jwks" }, async (claims, { app }) => {
    const user = await app.user(claims.sub ?? "");
    return user && { principal: { userId: user.id }, scopes: jwtScopes(claims) };
  }),
  session: cookieVerifier({ secret: ["new", "old"], find: (value) => ({ principal: { sid: value } }) }),
  signature: async ({ credential, request }) =>
    credential && (await verifySignature({ payload: request.bodyBytes ?? "", signature: credential, secret: "x" }))
      ? accept({ provider: "pay" as const })
      : skip(),
} satisfies ServerSecurity<App>;
export const handlers: Partial<ServerHandlers<App, typeof security>> = {
  itemGet: ({ itemId }, { auth }) => {
    // @ts-expect-error the principal has no such field
    if ("bearer" in auth) void auth.bearer.nope;
    return { id: itemId, name: "bearer" in auth ? auth.bearer.userId : auth.session.sid };
  },
};
const other = {
  bearer: jwtVerifier({ issuer: "i", audience: false, secret: "s" }),
  session: apiKeyVerifier([{ key: "k", principal: { service: "a" } }]),
  signature: credentialVerifier(async (key, { app }) => {
    const user = await app.user(await hashKey(key));
    return user && { principal: user };
  }),
} satisfies ServerSecurity<App>;
export const others: Partial<ServerHandlers<App, typeof other>> = {
  itemGet: ({ itemId }, { auth }) => ({ id: itemId, name: "bearer" in auth ? auth.bearer.sub ?? "" : auth.session.service }),
};
const hooks = { ...other, signature: webhookVerifier({ secret: "whsec_c2VjcmV0" }) } satisfies ServerSecurity<App>;
export const hooked: Partial<ServerHandlers<App, typeof hooks>> = {
  paymentHook: (_input, { principal, reply }) => {
    const id: string = principal.id;
    // @ts-expect-error a delivery has an id and a timestamp, and nothing else
    void [id, principal.provider];
    return reply(204);
  },
};
export const delivered: Promise<{ id: string; timestamp: number } | undefined> = verifyWebhook({ headers: new Headers(), payload: "", secret: "whsec_c2VjcmV0" });
// @ts-expect-error a JWT is checked with one kind of key or the other
jwtVerifier({ issuer: "i", audience: "a" });
createServer({ security: false });
`;
    await compileGenerated(document, { includeServerAuth: true }, usage);
  }, 30000);
});

describe("verifiers for keys and passwords", () => {
  it("skip an absent credential, and reject an unknown one", async () => {
    const verify = auth.credentialVerifier(async (key) =>
      key === "good" ? { principal: "ada", scopes: ["a"] } : undefined,
    );
    expect(await verify({ scheme })).toEqual({ verdict: "skip" });
    expect(await verify({ scheme, credential: "bad" })).toEqual(rejected);
    expect(await verify({ scheme, credential: "good" })).toEqual({
      verdict: "accept",
      principal: "ada",
      scopes: ["a"],
    });
  });

  it("find which of several API keys was sent", async () => {
    const verify = auth.apiKeyVerifier([
      { key: "key-one", principal: "one" },
      { key: "key-two", principal: "two", scopes: ["write"] },
    ]);
    expect(await verify({ credential: "key-one" })).toMatchObject({ principal: "one", scopes: [] });
    expect(await verify({ credential: "key-two" })).toMatchObject({ principal: "two", scopes: ["write"] });
    for (const credential of ["key-", "key-one ", "KEY-ONE", "key-onekey-two"]) {
      expect(await verify({ credential })).toEqual(rejected);
    }
  });

  it("refuse to start with a secret, an issuer or an audience that is not set", () => {
    const unset = undefined as unknown as string;
    const find = () => ({ principal: 1 });
    const jwt = { issuer: "i", audience: "a" };
    for (const secret of [unset, "", [], ["new", ""]] as string[]) {
      expect(() => auth.cookieVerifier({ secret, find })).toThrow("cookieVerifier: secret is missing or empty.");
      expect(() => auth.jwtVerifier({ ...jwt, secret })).toThrow("secret is missing or empty.");
    }
    expect(() => auth.apiKeyVerifier([{ key: unset, principal: 1 }])).toThrow("a key is missing or empty.");
    expect(() => auth.apiKeyVerifier([])).toThrow("a key is missing or empty.");
    // Unset, either would match the tokens that name none.
    for (const missing of [undefined, "", [], [""]]) {
      expect(() => auth.jwtReader({ ...jwt, secret: "s", issuer: missing })).toThrow("issuer is missing or empty.");
      expect(() => auth.jwtReader({ ...jwt, secret: "s", audience: missing })).toThrow("audience is missing or empty.");
    }
    expect(() => auth.jwtReader({ ...jwt, secret: "s", audience: false })).not.toThrow();
  });

  it("decode basic credentials", async () => {
    expect(auth.decodeBasic(basic("ada:pass:wörd"))).toEqual({ username: "ada", password: "pass:wörd" });
    expect(auth.decodeBasic(basic(":"))).toEqual({ username: "", password: "" });
    for (const malformed of [basic("no colon"), "%%%", "a", "", Buffer.from([0xff, 0x3a]).toString("base64")]) {
      expect(auth.decodeBasic(malformed)).toBeUndefined();
    }
    const verify = auth.basicVerifier(({ username, password }) =>
      username === "ada" && password === "pw" ? { principal: username } : undefined,
    );
    expect(await verify({ credential: basic("ada:pw") })).toMatchObject({ verdict: "accept", principal: "ada" });
    expect(await verify({ credential: basic("ada:no") })).toEqual(rejected);
    expect(await verify({ credential: "???" })).toEqual(rejected);
  });

  it("compare and hash", async () => {
    expect(await auth.constantTimeEqual("same", "same")).toBe(true);
    expect(await auth.constantTimeEqual("same", "sane")).toBe(false);
    expect(await auth.constantTimeEqual("same", "same2")).toBe(false);
    expect(await auth.hashKey("clé")).toBe(createHash("sha256").update("clé").digest("hex"));
  });

  it("check webhook signatures", async () => {
    const payload = '{"event":"paid"}';
    const hmac = (secret: string) => createHmac("sha256", secret).update(payload);
    const secret = "whsec";
    expect(await auth.verifySignature({ payload, signature: hmac(secret).digest("hex"), secret })).toBe(true);
    const signature = hmac(secret).digest("base64");
    const bytes = new TextEncoder().encode(payload);
    expect(await auth.verifySignature({ payload: bytes, signature, secret, encoding: "base64" })).toBe(true);
    expect(await auth.verifySignature({ payload, signature: hmac("old").digest("hex"), secret: ["new", "old"] })).toBe(
      true,
    );
    expect(await auth.verifySignature({ payload: `${payload} `, signature: hmac(secret).digest("hex"), secret })).toBe(
      false,
    );
    for (const malformed of ["", "zz", "abc", hmac(secret).digest("hex").slice(2)]) {
      expect(await auth.verifySignature({ payload, signature: malformed, secret })).toBe(false);
    }
  });
});

describe("Standard Webhooks", () => {
  // The known answers of the reference library's tests (standard-webhooks/libraries/javascript).
  const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
  const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
  const sentAt = 1614265330;
  const payload = '{"test": 2432232314}';
  const signature = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";
  const now = () => sentAt * 1000;
  const headers = { "webhook-id": id, "webhook-timestamp": String(sentAt), "webhook-signature": signature };
  const delivery = { id, timestamp: sentAt };
  const sign = (key: string, body: string | Uint8Array = payload, at: number | string = sentAt) =>
    `v1,${createHmac("sha256", Buffer.from(key.replace("whsec_", ""), "base64"))
      .update(`${id}.${at}.`)
      .update(body)
      .digest("base64")}`;

  it("accepts the reference library's signatures, of text and of bytes", async () => {
    expect(sign(secret)).toBe(signature);
    expect(await auth.verifyWebhook({ headers, payload, secret, now })).toEqual(delivery);
    expect(await auth.verifyWebhook({ headers, payload, secret: secret.slice(6), now })).toEqual(delivery);

    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    const binary = { ...headers, "webhook-signature": "v1,sEcZ042G8Crqgxbybb3y0eDxQR3TcfYsk11I1XULhSI=" };
    expect(await auth.verifyWebhook({ headers: binary, payload: bytes, secret, now })).toEqual(delivery);
  });

  it("reads the headers of a Request, and of a record in any case", async () => {
    expect(await auth.verifyWebhook({ headers: new Headers(headers), payload, secret, now })).toEqual(delivery);
    const titled = { "Webhook-Id": id, "Webhook-Timestamp": String(sentAt), "Webhook-Signature": signature };
    expect(await auth.verifyWebhook({ headers: titled, payload, secret, now })).toEqual(delivery);
  });

  it("accepts any one of several signatures, and any one of several secrets", async () => {
    const other = "whsec_b2xkLXNlY3JldC1vbGQtc2VjcmV0LW9sZA==";
    const many = ["v1", "v1,not-base64!", "v2a,AAAA", sign(other), signature].join(" ");
    const rotated = { ...headers, "webhook-signature": many };
    expect(await auth.verifyWebhook({ headers: rotated, payload, secret, now })).toEqual(delivery);
    expect(await auth.verifyWebhook({ headers, payload, secret: [other, secret], now })).toEqual(delivery);
    expect(await auth.verifyWebhook({ headers, payload, secret: other, now })).toBeUndefined();
  });

  it("refuses a body that was changed, another version's signature, and missing headers", async () => {
    expect(await auth.verifyWebhook({ headers, payload: `${payload} `, secret, now })).toBeUndefined();
    const renamed = { ...headers, "webhook-id": "msg_other" };
    expect(await auth.verifyWebhook({ headers: renamed, payload, secret, now })).toBeUndefined();
    const version = { ...headers, "webhook-signature": signature.replace("v1,", "v2,") };
    expect(await auth.verifyWebhook({ headers: version, payload, secret, now })).toBeUndefined();
    for (const name of Object.keys(headers)) {
      const partial = { ...headers, [name]: undefined };
      expect(await auth.verifyWebhook({ headers: partial, payload, secret, now })).toBeUndefined();
    }
  });

  it("refuses a timestamp too far from now, in the past or the future", async () => {
    const at = (seconds: number) => () => (sentAt + seconds) * 1000;
    expect(await auth.verifyWebhook({ headers, payload, secret, now: at(300) })).toEqual(delivery);
    expect(await auth.verifyWebhook({ headers, payload, secret, now: at(301) })).toBeUndefined();
    expect(await auth.verifyWebhook({ headers, payload, secret, now: at(-301) })).toBeUndefined();
    expect(await auth.verifyWebhook({ headers, payload, secret, now: at(3600), tolerance: 3600 })).toEqual(delivery);
    // A timestamp that was signed, but is not one.
    const odd = { ...headers, "webhook-timestamp": "1e9", "webhook-signature": sign(secret, payload, "1e9") };
    expect(await auth.verifyWebhook({ headers: odd, payload, secret, now: () => 1e12 })).toBeUndefined();
  });

  it("stops on a secret that is not a key", async () => {
    await expect(auth.verifyWebhook({ headers, payload, secret: "whsec_", now })).rejects.toThrow("base64");
    await expect(auth.verifyWebhook({ headers, payload, secret: "", now })).rejects.toThrow("missing or empty");
    expect(() => auth.webhookVerifier({ secret: "not base64!" })).toThrow("base64");
    expect(() => auth.webhookVerifier({ secret: [] })).toThrow("missing or empty");
  });

  it("is a verifier for the scheme of the signature header", async () => {
    const verify = auth.webhookVerifier({ secret, now });
    const args = (rawHeaders: Record<string, string | undefined>, body: object) => ({
      credential: rawHeaders["webhook-signature"],
      request: { rawHeaders, ...body },
    });
    const accepted = { verdict: "accept", principal: delivery, scopes: [] };
    expect(await verify(args(headers, { bodyBytes: new TextEncoder().encode(payload) }))).toEqual(accepted);
    expect(await verify(args(headers, { rawBody: payload }))).toEqual(accepted);
    expect(await verify(args(headers, { rawBody: "{}" }))).toEqual(rejected);
    // A body that the framework parsed, and did not keep, can't be checked: not even against a signature of no body.
    expect(await verify(args(headers, {}))).toEqual(rejected);
    const empty = { ...headers, "webhook-signature": sign(secret, "") };
    expect(await verify(args(empty, { rawBody: "" }))).toEqual(accepted);
    expect(await verify(args(empty, {}))).toEqual(rejected);
    const { "webhook-signature": _signature, ...unsigned } = headers;
    expect(await verify(args(unsigned, { rawBody: payload }))).toEqual({ verdict: "skip" });
  });
});

describe("signed cookies", () => {
  const now = () => 1_000_000_000;
  const options = { name: "sid", secret: "s3cret", now };

  it("give back the value that was signed, needing no escapes", async () => {
    for (const value of ["user-1", "", "a.b.c; =é%41"]) {
      const cookie = await auth.signCookie({ ...options, value, maxAge: 60 });
      expect(encodeURIComponent(cookie)).toBe(cookie);
      expect(await auth.verifyCookie({ ...options, cookie })).toBe(value);
    }
  });

  it("are refused when changed, renamed, expired or signed with another secret", async () => {
    const cookie = await auth.signCookie({ ...options, value: "user-1", maxAge: 60 });
    const [value, expiresAt, signature] = cookie.split(".");
    const forged = Buffer.from("user-2").toString("base64url");
    const verify = (change: object) => auth.verifyCookie({ ...options, cookie, ...change });
    expect(await verify({ cookie: `${forged}.${expiresAt}.${signature}` })).toBeUndefined();
    expect(await verify({ cookie: `${value}.${Number(expiresAt) + 1}.${signature}` })).toBeUndefined();
    expect(await verify({ cookie: `${cookie}.` })).toBeUndefined();
    expect(await verify({ cookie: `${value}.${expiresAt}` })).toBeUndefined();
    expect(await verify({ cookie: "" })).toBeUndefined();
    expect(await verify({ name: "theme" })).toBeUndefined();
    expect(await verify({ secret: "other" })).toBeUndefined();
    expect(await verify({ now: () => now() + 60_000 })).toBeUndefined();
    expect(await verify({ now: () => now() + 59_000 })).toBe("user-1");
  });

  it("outlive the rotation of their secret", async () => {
    const cookie = await auth.signCookie({ ...options, value: "user-1", maxAge: 60 });
    expect(await auth.verifyCookie({ ...options, secret: ["newer", "s3cret"], cookie })).toBe("user-1");
  });

  it("are checked under the name of the scheme's cookie", async () => {
    const verify = auth.cookieVerifier({
      secret: "s3cret",
      now,
      find: (value) => (value === "user-1" ? { principal: value } : undefined),
    });
    const cookie = (name: string, value: string) => auth.signCookie({ ...options, name, value, maxAge: 60 });
    const verdict = async (credential?: string) => verify({ name: "session", scheme: session, credential });
    expect(await verdict(await cookie("sid", "user-1"))).toMatchObject({ verdict: "accept", principal: "user-1" });
    expect(await verdict(await cookie("theme", "user-1"))).toEqual(rejected);
    expect(await verdict(await cookie("sid", "deleted"))).toEqual(rejected);
    expect(await verdict()).toEqual({ verdict: "skip" });
  });
});

describe("JWTs", () => {
  const time = 1_700_000_000;
  const claims = { iss: "https://id.test", aud: "api", sub: "ada", exp: time + 300, scope: "a b" };
  const base = { issuer: "https://id.test", audience: "api" };
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const curves = { ES256: "P-256", ES384: "P-384" };
  const pairs: Record<string, { publicKey: KeyObject; privateKey: KeyObject }> = {
    ...Object.fromEntries(["RS256", "RS384", "RS512", "PS256", "PS384", "PS512"].map((alg) => [alg, rsa])),
    ...Object.fromEntries(
      Object.entries(curves).map(([alg, namedCurve]) => [alg, generateKeyPairSync("ec", { namedCurve })]),
    ),
    EdDSA: generateKeyPairSync("ed25519"),
  };

  function part(value: unknown) {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
  }

  function jwt(alg: string, payload: Claims = claims, header: Claims = {}, key = pairs[alg]?.privateKey) {
    const data = `${part({ alg, kid: alg, ...header })}.${part(payload)}`;
    const signature = sign(alg === "EdDSA" ? null : `sha${alg.slice(2)}`, Buffer.from(data), {
      key: key!,
      dsaEncoding: "ieee-p1363",
      ...(alg.startsWith("PS") && {
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
      }),
    });
    return `${data}.${signature.toString("base64url")}`;
  }

  function hmacJwt(secret: string | Buffer, payload: Claims = claims, header: Claims = {}) {
    const data = `${part({ alg: "HS256", ...header })}.${part(payload)}`;
    return `${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`;
  }

  function jwk(alg: string, kid = alg) {
    return { ...pairs[alg]!.publicKey.export({ format: "jwk" }), kid, use: "sig" };
  }

  /** An issuer whose keys and clock the test controls. */
  function issuer(keys: unknown[]) {
    const state = { keys, fetches: 0, seconds: time, isDown: false, gate: Promise.resolve() };
    const options = {
      ...base,
      jwksUrl: "https://id.test/jwks",
      now: () => state.seconds * 1000,
      fetch: async () => {
        state.fetches++;
        await state.gate;
        return state.isDown ? new Response("oops", { status: 503 }) : Response.json({ keys: state.keys });
      },
    };
    return { state, options, read: auth.jwtReader(options) };
  }

  it("are accepted with every supported algorithm", async () => {
    const { read, state } = issuer(Object.keys(pairs).map((alg) => jwk(alg)));
    for (const alg of Object.keys(pairs)) {
      expect([alg, await read(jwt(alg))]).toEqual([alg, claims]);
    }
    expect(state.fetches).toBe(1);
  });

  it("are refused when forged", async () => {
    const { read } = issuer([jwk("RS256"), jwk("ES256")]);
    const [head, , signature] = jwt("RS256").split(".");
    const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const publicPem = rsa.publicKey.export({ type: "spki", format: "pem" });
    const forgeries = {
      "changed claims": `${head}.${part({ ...claims, sub: "eve" })}.${signature}`,
      "no signature": `${part({ alg: "none" })}.${part(claims)}.`,
      "a stranger's key": jwt("RS256", claims, {}, stranger),
      "the public key as an HMAC secret": hmacJwt(publicPem as string, claims, { kid: "RS256" }),
      "the key of another algorithm": jwt("RS256", claims, { kid: "ES256" }),
      "an extension it cannot understand": jwt("RS256", claims, { crit: ["exp"] }),
      "an inherited algorithm name": `${part({ alg: "constructor", kid: "RS256" })}.${part(claims)}.${signature}`,
      "a fourth part": `${jwt("RS256")}.x`,
    };
    for (const [forgery, token] of Object.entries(forgeries)) {
      expect([forgery, await read(token)]).toEqual([forgery, undefined]);
    }
    for (const malformed of ["", "a.b.c", "..", `${part([])}.${part(claims)}.${signature}`, "é.é.é"]) {
      expect(await read(malformed)).toBeUndefined();
    }
  });

  it("are refused for another issuer, audience or time", async () => {
    const { read, options } = issuer([jwk("RS256")]);
    const { exp: _exp, ...endless } = claims;
    const { aud: _aud, ...forAnyone } = claims;
    const refused = [
      { ...claims, iss: "https://evil.test" },
      { ...claims, iss: undefined },
      { ...claims, aud: "another-api" },
      { ...claims, aud: ["x", "y"] },
      forAnyone,
      endless,
      { ...claims, exp: time - 31 },
      { ...claims, exp: `${time + 300}` },
      { ...claims, nbf: time + 31 },
    ];
    for (const payload of refused) {
      expect(await read(jwt("RS256", payload))).toBeUndefined();
    }
    const accepted = [
      { ...claims, aud: ["x", "api"] },
      { ...claims, exp: time - 29, nbf: time + 29 },
    ];
    for (const payload of accepted) {
      expect(await read(jwt("RS256", payload))).toEqual(payload);
    }
    expect(await auth.jwtReader({ ...options, audience: false })(jwt("RS256", forAnyone))).toEqual(forAnyone);
    expect(await auth.jwtReader({ ...options, clockTolerance: 0 })(jwt("RS256", accepted[1]))).toBeUndefined();
  });

  it("are checked with HS256 only when a secret is configured", async () => {
    const read = auth.jwtReader({ ...base, secret: ["new", "old"], now: () => time * 1000 });
    expect(await read(hmacJwt("new"))).toEqual(claims);
    expect(await read(hmacJwt("old"))).toEqual(claims);
    expect(await read(hmacJwt("other"))).toBeUndefined();
    expect(await read(jwt("RS256"))).toBeUndefined();
    expect(await read(hmacJwt("new", claims, { alg: "none" }))).toBeUndefined();
  });

  it("follow the issuer's keys without asking for them too often", async () => {
    const { read, state } = issuer([jwk("RS256", "first")]);
    expect(await read(jwt("RS256", claims, { kid: "first" }))).toEqual(claims);
    state.keys = [jwk("RS256", "second")];
    const next = jwt("RS256", { ...claims, exp: time + 9999 }, { kid: "second" });
    expect(await read(next)).toBeUndefined();
    expect(state.fetches).toBe(1);
    state.seconds += 31;
    expect(await read(next)).toBeDefined();
    expect(state.fetches).toBe(2);
    // A withdrawn key is forgotten.
    expect(await read(jwt("RS256", claims, { kid: "first" }))).toBeUndefined();
    state.seconds += 601;
    expect(await read(next)).toBeDefined();
    expect(state.fetches).toBe(3);
  });

  it("wait for keys that are being fetched, and share the fetch", async () => {
    const { read, state } = issuer([jwk("RS256", "first")]);
    const old = jwt("RS256", claims, { kid: "first" });
    expect(await Promise.all([read(old), read(old)])).toEqual([claims, claims]);
    expect(state.fetches).toBe(1);

    state.keys = [jwk("RS256", "second")];
    state.seconds += 31;
    let open: () => void = () => undefined;
    state.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const next = jwt("RS256", claims, { kid: "second" });
    const reads = Promise.all([read(next), read(next), read(next)]);
    open();
    expect((await reads).map((item) => item?.sub)).toEqual(["ada", "ada", "ada"]);
    expect(state.fetches).toBe(2);
  });

  it("keep the last keys while the issuer is down, and fail loudly without any", async () => {
    const { read, state } = issuer([jwk("RS256")]);
    state.isDown = true;
    await expect(read(jwt("RS256"))).rejects.toThrow("Could not fetch the JWT keys from https://id.test/jwks.");
    state.isDown = false;
    const token = jwt("RS256", { ...claims, exp: time + 9999 });
    expect(await read(token)).toBeDefined();
    state.isDown = true;
    state.seconds += 601;
    expect(await read(token)).toBeDefined();
    expect(state.fetches).toBe(3);
  });

  it("give a verifier its principal and scopes", async () => {
    const { options } = issuer([jwk("RS256")]);
    const verify = auth.jwtVerifier(options);
    expect(await verify({ scheme })).toEqual({ verdict: "skip" });
    expect(await verify({ credential: "nonsense" })).toEqual(rejected);
    expect(await verify({ credential: jwt("RS256") })).toEqual({
      verdict: "accept",
      principal: claims,
      scopes: ["a", "b"],
    });
    const { scope: _scope, ...unscoped } = claims;
    const scopes = async (payload: Claims) => (await verify({ credential: jwt("RS256", payload) })).scopes;
    expect(await scopes({ ...unscoped, scp: ["c"] })).toEqual(["c"]);
    expect(await scopes({ ...unscoped, scp: "c d" })).toEqual(["c", "d"]);
    expect(await scopes(unscoped)).toEqual([]);

    const known = auth.jwtVerifier(options, async ({ sub }) =>
      sub === "ada" ? { principal: { id: sub } } : undefined,
    );
    expect(await known({ credential: jwt("RS256") })).toMatchObject({ principal: { id: "ada" }, scopes: [] });
    expect(await known({ credential: jwt("RS256", { ...claims, sub: "gone" }) })).toEqual(rejected);
  });
});
