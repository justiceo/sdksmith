import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";

const execFileAsync = promisify(execFile);
const generatedDir = join(process.cwd(), `.generated-oauth-${process.pid}`);

type Result<T> = { ok: true; value: T } | { ok: false; error: string; description: string };
interface Code {
  codeId: string;
  subject: string;
  hash: string;
  expiresAt: number;
  scopes: string[];
}
interface OAuth {
  metadata(): Record<string, unknown>;
  fetch(request: Request): Promise<Response | undefined>;
  describeClient(query: {
    clientId: string;
    redirectUri: string;
    state?: string;
  }): Result<{ name: string; redirectHost: string; deniedUrl: string }>;
  authorize(subject: string, request: Record<string, unknown>): Promise<Result<{ redirectUrl: string }>>;
}
interface Module {
  createMcpOAuth(config: Record<string, unknown>): OAuth;
  mcpOAuthScopes: string[];
}

let mod: Module;

beforeAll(async () => {
  await mkdir(generatedDir, { recursive: true });
  const document = await loadOpenApiDocument(join("test", "fixtures", "secured", "openapi.yaml"));
  const result = convertOpenApiToZod(document, { includeMcpOauth: true });
  const output = result.outputs.find((item) => item.path === "api/mcp-oauth.ts")!;
  const file = join(generatedDir, "mcp-oauth.ts");
  await writeFile(file, output.contents, "utf8");
  await execFileAsync(join(process.cwd(), "node_modules", ".bin", "tsc"), [
    "--noEmit",
    "--strict",
    "--skipLibCheck",
    "--target",
    "ES2022",
    "--lib",
    "ES2022,DOM",
    "--module",
    "ESNext",
    "--moduleResolution",
    "bundler",
    file,
  ]).catch((error: Error & { stdout?: string }) => {
    throw new Error(error.stdout ?? error.message, { cause: error });
  });
  mod = (await import(pathToFileURL(file).href)) as Module;
}, 30000);

afterAll(async () => {
  await rm(generatedDir, { recursive: true, force: true });
});

const claude = {
  clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
};
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");

function setup(overrides: Record<string, unknown> = {}) {
  let clock = 1_000;
  const codes = new Map<string, Code>();
  const issued: unknown[] = [];
  const oauth = mod.createMcpOAuth({
    issuer: "https://api.example.test",
    resource: "https://mcp.example.test/mcp",
    consentUrl: "https://app.example.test/connect",
    codes: {
      put: (code: Code) => void codes.set(code.codeId, code),
      take: ({ codeId, hash }: { codeId: string; hash: string }) => {
        const code = codes.get(codeId);
        if (!code || code.hash !== hash) {
          return undefined;
        }
        codes.delete(codeId);
        return code;
      },
    },
    issueToken: (grant: unknown) => {
      issued.push(grant);
      return { accessToken: `token-${issued.length}` };
    },
    now: () => clock,
    ...overrides,
  });
  return { oauth, codes, issued, advance: (ms: number) => (clock += ms) };
}

async function approve(oauth: OAuth, request: Record<string, unknown> = {}) {
  const result = await oauth.authorize("user-1", {
    ...claude,
    codeChallenge: challenge,
    state: "s1",
    scopes: ["items.read"],
    ...request,
  });
  if (!result.ok) {
    throw new Error(result.description);
  }
  const url = new URL(result.value.redirectUrl);
  return { url, code: url.searchParams.get("code")! };
}

function token(oauth: OAuth, fields: Record<string, string>) {
  return oauth.fetch(
    new Request("https://api.example.test/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: claude.clientId,
        redirect_uri: claude.redirectUri,
        code_verifier: verifier,
        ...fields,
      }),
    }),
  );
}

async function json(response: Response | undefined) {
  return {
    status: response!.status,
    headers: response!.headers,
    body: (await response!.json()) as Record<string, unknown>,
  };
}

describe("generated MCP OAuth server", () => {
  it("serves metadata naming the endpoints, PKCE and the document's scopes", async () => {
    const { oauth } = setup();
    const response = await json(
      await oauth.fetch(new Request("https://api.example.test/.well-known/oauth-authorization-server")),
    );
    expect(response.body).toMatchObject({
      issuer: "https://api.example.test",
      authorization_endpoint: "https://app.example.test/connect",
      token_endpoint: "https://api.example.test/oauth/token",
      registration_endpoint: "https://api.example.test/oauth/register",
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["items.admin", "items.read", "items.write"],
    });
    expect(await oauth.fetch(new Request("https://api.example.test/other"))).toBeUndefined();
  });

  it("serves the endpoints it advertises under a path-bearing issuer", async () => {
    const { oauth } = setup({ issuer: "https://api.example.test/auth" });
    const metadata = await json(
      await oauth.fetch(new Request("https://api.example.test/.well-known/oauth-authorization-server/auth")),
    );
    const tokenEndpoint = String(metadata.body.token_endpoint);
    expect(tokenEndpoint).toBe("https://api.example.test/auth/oauth/token");
    const response = await json(
      await oauth.fetch(new Request(tokenEndpoint, { method: "POST", body: new URLSearchParams({ grant_type: "x" }) })),
    );
    expect(response.body).toMatchObject({ error: "unsupported_grant_type" });
    const registration = await oauth.fetch(
      new Request(String(metadata.body.registration_endpoint), { method: "POST", body: "{}" }),
    );
    expect(registration?.status).toBe(400);
  });

  it("runs consent, code and token, and the code works once", async () => {
    const { oauth, issued } = setup();
    expect(oauth.describeClient({ ...claude, state: "s1" })).toMatchObject({
      ok: true,
      value: { name: "Claude", redirectHost: "claude.ai" },
    });
    const { url, code } = await approve(oauth);
    expect(url.searchParams.get("state")).toBe("s1");
    expect(url.searchParams.get("iss")).toBe("https://api.example.test");
    const first = await json(await token(oauth, { code }));
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ access_token: "token-1", token_type: "Bearer", scope: "items.read" });
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(issued).toEqual([
      {
        subject: "user-1",
        client: { id: claude.clientId, name: "Claude" },
        scopes: ["items.read"],
        resource: "https://mcp.example.test/mcp",
      },
    ]);
    expect((await json(await token(oauth, { code }))).body.error).toBe("invalid_grant");
  });

  it("stores only a hash of the code", async () => {
    const { oauth, codes } = setup();
    const { code } = await approve(oauth);
    const [stored] = [...codes.values()];
    expect(stored!.hash).toBe(createHash("sha256").update(code).digest("hex"));
    expect(JSON.stringify(stored)).not.toContain(code);
  });

  it("refuses a wrong PKCE verifier, and the code is spent", async () => {
    const { oauth } = setup();
    const { code } = await approve(oauth);
    expect((await json(await token(oauth, { code, code_verifier: "w".repeat(43) }))).body.error).toBe("invalid_grant");
    expect((await json(await token(oauth, { code }))).body.error).toBe("invalid_grant");
  });

  it("refuses an expired code", async () => {
    const { oauth, advance } = setup();
    const { code } = await approve(oauth);
    advance(10 * 60 * 1000);
    expect((await json(await token(oauth, { code }))).body).toMatchObject({
      error: "invalid_grant",
      error_description: "This authorization code has expired.",
    });
  });

  it("refuses a token request whose client, redirect or resource differs", async () => {
    for (const fields of [
      { client_id: "https://chatgpt.com/oauth/client.json" },
      { redirect_uri: "https://claude.com/api/mcp/auth_callback" },
      { resource: "https://elsewhere.test/mcp" },
    ]) {
      const { oauth } = setup();
      const { code } = await approve(oauth);
      const result = await json(await token(oauth, { code, ...fields }));
      expect(result.status).toBe(400);
      expect(["invalid_grant", "invalid_target"]).toContain(result.body.error as string);
    }
  });

  it("refuses redirects that aren't listed and names clients from the list only", async () => {
    const { oauth } = setup();
    expect(oauth.describeClient({ clientId: claude.clientId, redirectUri: "https://evil.test/callback" }).ok).toBe(
      false,
    );
    expect(
      (
        await oauth.authorize("u", {
          clientId: "https://evil.test/client.json",
          redirectUri: "https://evil.test/cb",
          codeChallenge: challenge,
          scopes: ["items.read"],
        })
      ).ok,
    ).toBe(false);
  });

  it("refuses an S256-less challenge, unknown scopes and another resource", async () => {
    const { oauth } = setup();
    const ask = (request: Record<string, unknown>) =>
      oauth.authorize("u", { ...claude, codeChallenge: challenge, scopes: ["items.read"], ...request });
    expect(await ask({ codeChallengeMethod: "plain" })).toMatchObject({ ok: false, error: "invalid_request" });
    expect(await ask({ codeChallenge: "short" })).toMatchObject({ ok: false, error: "invalid_request" });
    expect(await ask({ scopes: ["admin"] })).toMatchObject({ ok: false, error: "invalid_scope" });
    expect(await ask({ scopes: [] })).toMatchObject({ ok: false, error: "invalid_scope" });
    expect(await ask({ resource: "https://elsewhere.test/mcp" })).toMatchObject({ ok: false, error: "invalid_target" });
  });

  it("registers clients statelessly, for listed or loopback redirects only", async () => {
    const { oauth } = setup();
    const register = async (body: unknown) =>
      json(
        await oauth.fetch(
          new Request("https://api.example.test/oauth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        ),
      );
    const gemini = "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc123";
    const google = await register({ client_name: "Google", redirect_uris: [gemini] });
    expect(google.status).toBe(201);
    expect(oauth.describeClient({ clientId: google.body.client_id as string, redirectUri: gemini })).toMatchObject({
      ok: true,
      value: { name: "Gemini" },
    });

    const local = await register({ client_name: "Inspector", redirect_uris: ["http://localhost:6274/oauth/callback"] });
    expect(
      oauth.describeClient({
        clientId: local.body.client_id as string,
        redirectUri: "http://localhost:6274/oauth/callback",
      }),
    ).toMatchObject({
      ok: true,
      value: { name: "Inspector on this computer" },
    });

    expect((await register({ client_name: "Claude", redirect_uris: ["https://evil.test/cb"] })).body.error).toBe(
      "invalid_redirect_uri",
    );
  });

  it("answers CORS preflight and can turn registration off", async () => {
    const { oauth } = setup({ registerPath: false });
    const preflight = await oauth.fetch(new Request("https://api.example.test/oauth/token", { method: "OPTIONS" }));
    expect(preflight!.status).toBe(204);
    expect(preflight!.headers.get("access-control-allow-origin")).toBe("*");
    expect(oauth.metadata().registration_endpoint).toBeUndefined();
    expect(
      await oauth.fetch(new Request("https://api.example.test/oauth/register", { method: "POST" })),
    ).toBeUndefined();
  });

  it("refuses unsupported grant types", async () => {
    const { oauth } = setup();
    expect((await json(await token(oauth, { grant_type: "refresh_token" }))).body.error).toBe("unsupported_grant_type");
  });
});
