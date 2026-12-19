import { readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { convertOpenApiToZod } from "../src/index.ts";
import { loadOpenApiDocument } from "../src/loader.ts";

const fixturesDir = join("test", "fixtures");
// Server snapshots stay to a couple of representative fixtures; every fixture is still compiled by the test suite.
const serverFixtures = new Set(["operations", "petstore", "secured"]);

async function fileExists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const entries = await readdir(fixturesDir, { withFileTypes: true });
  const fixtures = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const fixture of fixtures) {
    const dir = join(fixturesDir, fixture);
    const openapiPath = join(dir, "openapi.yaml");
    if (!(await fileExists(openapiPath))) {
      continue;
    }

    const document = await loadOpenApiDocument(openapiPath);

    const multiFile = convertOpenApiToZod(document);
    const byPath = new Map(multiFile.outputs.map((output) => [output.path, output.contents]));
    await writeFile(join(dir, "expected-schema.ts"), byPath.get("api/schema.ts") ?? "", "utf8");
    await writeFile(join(dir, "expected-operations.ts"), byPath.get("api/operations.ts") ?? "", "utf8");
    if (byPath.has("api/router.ts")) {
      await writeFile(join(dir, "expected-router.ts"), byPath.get("api/router.ts"), "utf8");
    }

    const singleFile = convertOpenApiToZod(document, { outputMode: "singleFile" });
    await writeFile(join(dir, "expected.ts"), singleFile.outputs[0].contents, "utf8");

    const withClient = convertOpenApiToZod(document, { includeClient: true });
    const clientOutput = withClient.outputs.find((output) => output.path === "api/client.ts");
    if (clientOutput) {
      await writeFile(join(dir, "expected-client.ts"), clientOutput.contents, "utf8");
    }

    if (serverFixtures.has(fixture)) {
      const withServer = convertOpenApiToZod(document, { includeServer: true });
      const serverOutput = withServer.outputs.find((output) => output.path === "api/server.ts");
      await writeFile(join(dir, "expected-server.ts"), serverOutput.contents, "utf8");

      const withMcp = convertOpenApiToZod(document, { includeMcp: true });
      const mcpOutput = withMcp.outputs.find((output) => output.path === "api/mcp.ts");
      await writeFile(join(dir, "expected-mcp.ts"), mcpOutput.contents, "utf8");
    }

    await writeFile(join(dir, "diagnostics.json"), `${JSON.stringify(multiFile.diagnostics, null, 2)}\n`, "utf8");

    console.log(`regenerated ${fixture}`);
  }

  // Mirrors summarizeDiagnostics in test/realworld.test.ts.
  const examples = (await readdir("examples", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const summary = {};
  for (const name of examples) {
    const document = await loadOpenApiDocument(join("examples", name, "openapi.yaml"));
    const result = convertOpenApiToZod(document, { includeClient: true, includeServer: true, includeMcpWorker: true });
    const counts = {};
    for (const { level, code } of result.diagnostics) {
      counts[`${level}:${code}`] = (counts[`${level}:${code}`] ?? 0) + 1;
    }
    summary[name] = Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
  }
  await writeFile(join("test", "realworld-diagnostics.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log("regenerated test/realworld-diagnostics.json");
}

main();
