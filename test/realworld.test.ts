import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { type ConversionResult, convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";

const execFileAsync = promisify(execFile);
const examplesDir = "examples";
const examples = (await readdir(examplesDir, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

// Both tests share one conversion per spec: parsing the multi-MB Stripe and Kubernetes YAML dominates.
const conversions = new Map<string, Promise<ConversionResult>>();
function convertExample(name: string): Promise<ConversionResult> {
  let conversion = conversions.get(name);
  if (!conversion) {
    conversion = loadOpenApiDocument(join(examplesDir, name, "openapi.yaml")).then((document) =>
      convertOpenApiToZod(document, { includeClient: true, includeServer: true, includeMcpWorker: true }),
    );
    conversions.set(name, conversion);
  }
  return conversion;
}

// Counts rather than full diagnostics keep the snapshot small while still flagging any change in coverage.
function summarizeDiagnostics(result: ConversionResult): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { level, code } of result.diagnostics) {
    const key = `${level}:${code}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

describe("real-world specs in examples/", () => {
  it("convert with the same diagnostics as the snapshot", async () => {
    const expected = JSON.parse(await readFile(join("test", "realworld-diagnostics.json"), "utf8"));
    const actual: Record<string, Record<string, number>> = {};
    for (const name of examples) {
      actual[name] = summarizeDiagnostics(await convertExample(name));
    }
    expect(actual).toEqual(expected);
  }, 60_000);

  // One tsc pass over every example's full output (schemas, router, client, server, MCP) is far
  // faster than one pass per example; Stripe and Kubernetes alone emit ~2 MB each.
  it("emit TypeScript that compiles", async () => {
    const dir = await mkdtemp(join(process.cwd(), ".generated-"));
    const generatedFiles: string[] = [];

    try {
      for (const name of examples) {
        for (const output of (await convertExample(name)).outputs) {
          const generatedFile = join(dir, name, output.path);
          await mkdir(dirname(generatedFile), { recursive: true });
          await writeFile(generatedFile, output.contents, "utf8");
          generatedFiles.push(generatedFile);
        }
      }

      await execFileAsync(
        join(process.cwd(), "node_modules", ".bin", "tsc"),
        [
          "--noEmit",
          "--strict",
          "--skipLibCheck",
          "--target",
          "ES2022",
          "--module",
          "ESNext",
          "--moduleResolution",
          "bundler",
          ...generatedFiles,
        ],
        { maxBuffer: 16 * 1024 * 1024 },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
