import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertOpenApiToZod } from "../src/index.js";

// Path, query, header and cookie values arrive as text. Each case here is a request that a type-blind reading
// ("123" is a number, "true" is a boolean) refuses or misreads.

interface RouteResult {
  success: boolean;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  cookies?: Record<string, unknown>;
  error?: { code: string; location?: string };
}
interface Module {
  getRoute(request: {
    method: string;
    url?: string;
    path?: string;
    query?: unknown;
    headers?: unknown;
    cookies?: unknown;
  }): Promise<RouteResult>;
}

function stringParam(name: string, where = "query") {
  return { name, in: where, schema: { type: "string" } };
}
const document = {
  openapi: "3.1.0",
  info: { title: "Coercion", version: "1.0.0" },
  paths: {
    "/search": {
      get: {
        operationId: "search",
        parameters: [
          stringParam("q"),
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1 } },
          { name: "ratio", in: "query", schema: { type: "number" } },
          { name: "exact", in: "query", schema: { type: "boolean", default: false } },
          { name: "tags", in: "query", schema: { type: "array", items: { type: "string" } } },
          { name: "ids", in: "query", schema: { type: "array", items: { type: "integer" } } },
          { name: "csv", in: "query", explode: false, schema: { type: "array", items: { type: "string" } } },
          { name: "sort", in: "query", schema: { type: "string", enum: ["asc", "desc", "1"] } },
          { name: "page", in: "query", schema: { type: ["string", "null"] } },
          { name: "either", in: "query", schema: { oneOf: [{ type: "string" }, { type: "integer" }] } },
          { name: "hub.challenge", in: "query", schema: { type: "string" } },
          { name: "ref", in: "query", schema: { $ref: "#/components/schemas/Reference" } },
          stringParam("X-Trace", "header"),
          { name: "X-Attempt", in: "header", schema: { type: "integer" } },
          { name: "X-Accept", in: "header", schema: { type: "array", items: { type: "string" } } },
          stringParam("session", "cookie"),
          { name: "visits", in: "cookie", schema: { type: "integer" } },
        ],
        responses: { "204": { description: "OK" } },
      },
    },
    "/items/{itemId}/versions/{version}": {
      get: {
        operationId: "getVersion",
        parameters: [
          { name: "itemId", in: "path", required: true, schema: { type: "string" } },
          { name: "version", in: "path", required: true, schema: { type: "integer" } },
        ],
        responses: { "204": { description: "OK" } },
      },
    },
  },
  components: { schemas: { Reference: { type: "string", minLength: 1 } } },
};

const generatedDir = join(process.cwd(), `.generated-coercion-${process.pid}`);
let mod: Module;

beforeAll(async () => {
  await mkdir(generatedDir, { recursive: true });
  const result = convertOpenApiToZod(document, { outputMode: "singleFile" });
  const file = join(generatedDir, "routes.mts");
  await writeFile(file, result.outputs[0].contents, "utf8");
  mod = (await import(pathToFileURL(file).href)) as Module;
});

afterAll(async () => {
  await rm(generatedDir, { recursive: true, force: true });
});

async function search(queryString: string, headers: Record<string, string> = {}): Promise<RouteResult> {
  return mod.getRoute({ method: "GET", url: `/search?${queryString}`, headers });
}

describe("route values are read as the type their schema declares", () => {
  it("keeps text that looks like a number or a boolean as text for a string", async () => {
    expect((await search("q=123")).query).toEqual({ q: "123", exact: false });
    expect((await search("q=true")).query).toEqual({ q: "true", exact: false });
    expect((await search("q=007")).query).toEqual({ q: "007", exact: false });
    expect((await search("hub.challenge=1158201444")).query).toMatchObject({ "hub.challenge": "1158201444" });
    expect((await search("page=12345")).query).toMatchObject({ page: "12345" });
    expect((await search("ref=42")).query).toMatchObject({ ref: "42" });
    expect((await search("sort=1")).query).toMatchObject({ sort: "1" });
  });

  it("reads numbers and booleans where the schema asks for them", async () => {
    expect((await search("limit=25&ratio=0.5&exact=true")).query).toEqual({ limit: 25, ratio: 0.5, exact: true });
    expect((await search("exact=false")).query).toEqual({ exact: false });
  });

  it("refuses text that is not the declared type instead of guessing", async () => {
    for (const queryString of ["limit=abc", "limit=", "limit=1e3", "limit=0x10", "exact=yes", "exact=1"]) {
      const result = await search(queryString);
      expect(result.success).toBe(false);
      expect(result.error).toMatchObject({ code: "validation", location: "query" });
    }
  });

  it("makes one value for an array parameter an array of one", async () => {
    expect((await search("tags=a")).query).toMatchObject({ tags: ["a"] });
    expect((await search("tags=a&tags=b")).query).toMatchObject({ tags: ["a", "b"] });
    expect((await search("tags=1&tags=2")).query).toMatchObject({ tags: ["1", "2"] });
    expect((await search("ids=7")).query).toMatchObject({ ids: [7] });
    expect((await search("ids=7&ids=8")).query).toMatchObject({ ids: [7, 8] });
  });

  it("splits a comma-separated list only when the parameter says explode: false", async () => {
    expect((await search("csv=a,b")).query).toMatchObject({ csv: ["a", "b"] });
    expect((await search("tags=a,b")).query).toMatchObject({ tags: ["a,b"] });
  });

  it("refuses a repeated name where one value is expected", async () => {
    const result = await search("q=a&q=b");
    expect(result.success).toBe(false);
    expect(result.error).toMatchObject({ code: "validation", location: "query" });
  });

  it("guesses only where the schema names no single type", async () => {
    expect((await search("either=5")).query).toMatchObject({ either: 5 });
    expect((await search("either=five")).query).toMatchObject({ either: "five" });
  });

  it("applies the same rules to path parameters, headers and cookies", async () => {
    const path = await mod.getRoute({ method: "GET", url: "/items/0042/versions/3" });
    expect(path.params).toEqual({ itemId: "0042", version: 3 });
    const badPath = await mod.getRoute({ method: "GET", url: "/items/a/versions/latest" });
    expect(badPath.error).toMatchObject({ code: "validation", location: "params" });

    const result = await search("", {
      "X-Trace": "20250101",
      "X-Attempt": "2",
      "X-Accept": "a, b",
      Cookie: "session=0123; visits=4",
    });
    expect(result.headers).toEqual({ "x-trace": "20250101", "x-attempt": 2, "x-accept": ["a", "b"] });
    expect(result.cookies).toEqual({ session: "0123", visits: 4 });
  });

  it("types values a framework already split into query and cookies objects", async () => {
    const result = await mod.getRoute({
      method: "GET",
      path: "/search",
      query: { q: "123", limit: "5", tags: "a", ids: ["1", "2"] },
      cookies: { session: "99", visits: "3" },
      headers: {},
    });
    expect(result.query).toEqual({ q: "123", limit: 5, tags: ["a"], ids: [1, 2], exact: false });
    expect(result.cookies).toEqual({ session: "99", visits: 3 });
  });
});
