import { afterAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";

// An OAuth MCP client's whole flow against generated code: MCP worker, enforcing API server and OAuth module.
interface ApiModule {
  createServer(options: Record<string, unknown>): { fetch(request: Request): Promise<Response> };
  accept(principal: unknown, scopes?: string[]): unknown;
  reject(status?: number): unknown;
  skip(): unknown;
}
interface WorkerModule {
  default: { fetch(request: Request, env: Record<string, string>): Promise<Response> };
}
interface OAuthModule {
  createMcpOAuth(config: Record<string, unknown>): {
    fetch(request: Request): Promise<Response>;
    describeClient(query: { clientId: string; redirectUri: string }): { value: { name: string } };
    authorize(subject: string, request: Record<string, unknown>): Promise<{ value: { redirectUrl: string } }>;
  };
}
interface StoredCode {
  codeId: string;
  hash: string;
}
interface HandlerContext {
  auth: { bearer: { subject: string } };
  reply(status: number, body?: unknown): unknown;
}

const dir = await mkdtemp(join(process.cwd(), ".generated-oauth-e2e-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

async function generate(): Promise<{ api: ApiModule; worker: WorkerModule; oauth: OAuthModule }> {
  const document = await loadOpenApiDocument(join("test", "fixtures", "secured", "openapi.yaml"));
  const result = convertOpenApiToZod(document, {
    outputMode: "singleFile",
    outputFileName: "schemas.mts",
    includeServer: true,
    includeMcpWorker: true,
    includeMcpOauth: true,
  });
  for (const output of result.outputs) {
    await writeFile(join(dir, output.path.replace(/\.ts$/, ".mts")), output.contents, "utf8");
  }
  const load = (name: string) => import(pathToFileURL(join(dir, name)).href);
  return { api: await load("schemas.mts"), worker: await load("mcp-worker.mts"), oauth: await load("mcp-oauth.mts") };
}

const version = "2026-07-28";
const meta = { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {} };

function mcpCall(name: string, args: Record<string, unknown>, token?: string): Request {
  return new Request("https://mcp.example.test/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": version,
      "mcp-method": "tools/call",
      "mcp-name": name,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args, _meta: meta },
    }),
  });
}

describe("MCP OAuth end to end", () => {
  it("challenges, signs in, calls a tool, and re-challenges after revocation", async () => {
    const { api, worker, oauth: oauthModule } = await generate();
    const tokens = new Map<string, { subject: string; scopes: string[] }>();
    const codes = new Map<string, StoredCode>();
    const oauth = oauthModule.createMcpOAuth({
      issuer: "https://api.example.test",
      resource: "https://mcp.example.test/mcp",
      consentUrl: "https://app.example.test/connect",
      codes: {
        put: (code: StoredCode) => void codes.set(code.codeId, code),
        take: ({ codeId, hash }: StoredCode) => {
          const code = codes.get(codeId);
          codes.delete(codeId);
          return code?.hash === hash ? code : undefined;
        },
      },
      issueToken: ({ subject, scopes }: { subject: string; scopes: string[] }) => {
        const accessToken = `tok_${tokens.size + 1}`;
        tokens.set(accessToken, { subject, scopes });
        return { accessToken };
      },
    });
    const server = api.createServer({
      security: {
        bearer: ({ credential }: { credential?: string }) => {
          const token = credential ? tokens.get(credential) : undefined;
          return token
            ? api.accept({ subject: token.subject }, token.scopes)
            : credential
              ? api.reject(401)
              : api.skip();
        },
        session: () => api.skip(),
        signature: () => api.reject(401),
      },
      handlers: {
        health: () => ({ ok: true }),
        itemGet: ({ itemId }: { itemId: string }, { auth }: HandlerContext) => ({
          id: itemId,
          name: `owned by ${auth.bearer.subject}`,
        }),
        itemCreate: (_input: unknown, { reply }: HandlerContext) => reply(201, { id: "it_new", name: "new" }),
        feedGet: () => ({ personal: false }),
        thingGet: (_input: unknown, { reply }: HandlerContext) => reply(204),
        paymentHook: (_input: unknown, { reply }: HandlerContext) => reply(204),
        oauthToken: () => ({ access_token: "unused" }),
      },
    });
    const env = { API_BASE_URL: "https://api.example.test", MCP_AUTHORIZATION_SERVER: "https://api.example.test" };
    const originalFetch = globalThis.fetch;
    // The worker's upstream calls reach the generated API server in-process.
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      server.fetch(new Request(input, init))) as typeof fetch;
    try {
      const challenge = await worker.default.fetch(mcpCall("itemGet", { itemId: "it_1" }), env);
      expect(challenge.status).toBe(401);
      const resourceMetadataUrl = /resource_metadata="([^"]+)"/.exec(
        challenge.headers.get("www-authenticate") ?? "",
      )?.[1];
      expect(resourceMetadataUrl).toBe("https://mcp.example.test/.well-known/oauth-protected-resource/mcp");

      const resource = await (await worker.default.fetch(new Request(resourceMetadataUrl!), env)).json();
      expect(resource.authorization_servers).toEqual(["https://api.example.test"]);
      const metadata = await (
        await oauth.fetch(new Request(`${resource.authorization_servers[0]}/.well-known/oauth-authorization-server`))
      ).json();

      const redirectUri = "http://127.0.0.1:33418/callback";
      const registration = await (
        await oauth.fetch(
          new Request(metadata.registration_endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_name: "Claude Code", redirect_uris: [redirectUri] }),
          }),
        )
      ).json();

      const verifier = "e2e-verifier-".padEnd(64, "x");
      const consent = oauth.describeClient({ clientId: registration.client_id, redirectUri });
      expect(consent.value.name).toBe("Claude Code on this computer");
      const approved = await oauth.authorize("user-7", {
        clientId: registration.client_id,
        redirectUri,
        codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
        scopes: ["items.read"],
        resource: resource.resource,
      });
      const code = new URL(approved.value.redirectUrl).searchParams.get("code");

      const grant = await (
        await oauth.fetch(
          new Request(metadata.token_endpoint, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code: code!,
              client_id: registration.client_id,
              redirect_uri: redirectUri,
              code_verifier: verifier,
              resource: resource.resource,
            }),
          }),
        )
      ).json();
      expect(grant.token_type).toBe("Bearer");

      const call = await worker.default.fetch(mcpCall("itemGet", { itemId: "it_1" }, grant.access_token), env);
      expect(call.status).toBe(200);
      const result = await call.json();
      expect(result.result.isError).toBeFalsy();
      expect(result.result.structuredContent).toEqual({ id: "it_1", name: "owned by user-7" });

      // items.write was never granted.
      const write = await (
        await worker.default.fetch(mcpCall("itemCreate", { body: { name: "x" } }, grant.access_token), env)
      ).json();
      expect(write.result.isError).toBe(true);

      tokens.clear();
      const revoked = await worker.default.fetch(mcpCall("itemGet", { itemId: "it_1" }, grant.access_token), env);
      expect(revoked.status).toBe(401);
      expect(revoked.headers.get("www-authenticate")).toContain('error="invalid_token"');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
