#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { SdksmithConfig } from "./config.js";
import { loadConfigFile } from "./config-file.js";
import type { ConvertOpenApiToZodOptions } from "./core.js";
import { type ApiChange, diffOpenApiDocuments } from "./diff.js";
import { asRecord } from "./emit.js";
import { publicDocument } from "./filter.js";
import { generate as generateSdk } from "./index.js";
import { lintOpenApiDocument } from "./lint.js";
import { loadOpenApiDocument, loadOpenApiSource, parseOpenApiText } from "./loader.js";

type Command = "generate" | "lint" | "diff";

/** What the command line said, and nothing it left out: the config file fills the rest. */
interface CliFlags {
  command: Command;
  config?: string;
  noConfig: boolean;
  input?: string;
  output?: string;
  bundle?: string;
  codeSamples?: boolean;
  failOnWarning?: boolean;
  convert: ConvertOpenApiToZodOptions;
  base?: string;
  all: boolean;
  allow: string[];
}

type ParsedCli = CliFlags | { command: "help" } | { command: "version" };

const usage = `Usage: sdksmith --input <path> --output <dir> [options]
       sdksmith lint [--input <path>]
       sdksmith diff --base <path|-> [--input <path>] [--all] [--allow <code>[@<pointer>]]

Convert an OpenAPI 3.0.x, 3.1.x or 3.2.x YAML/JSON document into Zod 4 validators.
lint checks the document against the config file's rules; diff lists what changed since --base.

Options also come from sdksmith.config.{ts,mts,js,mjs,json} in the working directory; a flag overrides it.

Required (here or in the config file):
  --input <path>              OpenAPI YAML or JSON file, or a directory of them to join into one document.
  --output <dir>              Directory for generated files. Not needed when only --bundle is wanted.

Options:
  --config <path>             Config file to use instead of the working directory's sdksmith.config.*.
  --no-config                 Ignore the working directory's config file.
  --bundle <file>             Also write the whole document, joined, as one JSON file.
  --code-samples              Add TypeScript client examples to --bundle.
  --exclude-internal          Remove x-internal items from output and bundle.
  --output-file <name>        Generated file name for --single-file. Default: schemas.ts.
  --name-prefix <value>       Prefix for component schema exports.
  --name-suffix <value>       Suffix for component schema exports. Default: Schema.
  --operation-prefix <value>  Prefix for operation exports.
  --operation-suffix <value>  Suffix for operation exports. Default: Operation.
  --no-types                  Skip inferred schema type exports.
  --no-route-map              Skip the aggregate routes export.
  --include-client            Emit a typed fetch-based client SDK (api/client.ts).
  --include-server            Emit a typed server stub with handler registration and test helpers (api/server.ts).
  --no-server-examples        With --include-server: leave out the per-operation examples (and so inject() and mock).
  --include-mcp               Emit an MCP server exposing each operation as a tool (api/mcp.ts; implies the client).
  --include-mcp-worker        Also emit a Cloudflare Workers entry point for the MCP server (api/mcp-worker.ts).
  --include-mcp-oauth         Emit an OAuth authorization server for MCP clients (api/mcp-oauth.ts).
  --client-validation <mode>  full (default) or none: a client that validates nothing and imports no schemas.
  --no-descriptions           Leave OpenAPI descriptions out of the Zod schemas (and MCP tool schemas).
  --no-pure                   Don't mark generated constants @__PURE__ for tree-shaking.
  --include-tag <tag>         Keep only operations with this tag. Repeatable.
  --exclude-tag <tag>         Drop operations with this tag. Repeatable.
  --operation <operationId>   Keep only this operation. Repeatable.
  --only-mcp                  Keep only operations that get an MCP tool (x-mcp).
  --no-operation-types        Skip inferred operation request and response types.
  --no-security-validators    Skip security credential validators.
  --no-metadata               Skip document metadata export.
  --single-file               Emit schemas.ts instead of api/schema.ts, api/operations.ts, and api/router.ts.
  --strict-objects            Generate strict object schemas where possible.
  --media-type <value>        Include an additional request/response media type. Repeatable.
  --exclude-deprecated        Skip deprecated operations and reusable components where possible.
  --include-default-values    Emit generated default values in operation metadata.
  --custom-format <value>     Register a string format: name=module#import. Repeatable.
  --fail-on-warning           Exit non-zero when warnings are emitted.

diff:
  --base <path|->             The document to compare against: a file, a directory, or - for standard input.
  --all                       Also list the compatible changes.
  --allow <code>[@<pointer>]  Accept a breaking change by its code, anywhere or under a JSON pointer. Repeatable.

  --help, -h                  Print this help text.
  --version, -v               Print the package version.
`;

async function readPackageVersion(): Promise<string> {
  const packageJsonUrl = new URL("../package.json", import.meta.url);
  const packageJson = JSON.parse(await readFile(packageJsonUrl, "utf8")) as {
    version?: unknown;
  };
  return typeof packageJson.version === "string" ? packageJson.version : "0.0.0";
}

function isFlag(value: string | undefined): boolean {
  return value === undefined || value.startsWith("-");
}

function requireValue(arg: string, value: string | undefined): string {
  if (value === undefined || isFlag(value)) {
    throw new Error(`${arg} requires a value`);
  }
  return value;
}

const commands: readonly Command[] = ["generate", "lint", "diff"];

function parseArgs(argv: string[]): ParsedCli {
  if (argv.includes("--help") || argv.includes("-h")) {
    return { command: "help" };
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    return { command: "version" };
  }

  const named = commands.find((command) => command === argv[0]);
  const convert: ConvertOpenApiToZodOptions = {};
  const flags: CliFlags = { command: named ?? "generate", noConfig: false, convert, all: false, allow: [] };

  for (let index = named ? 1 : 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    const value = argv[index + 1];
    switch (arg) {
      case "--config":
        flags.config = requireValue(arg, value);
        index += 1;
        break;
      case "--no-config":
        flags.noConfig = true;
        break;
      case "--input":
        flags.input = requireValue(arg, value);
        index += 1;
        break;
      case "--output":
        flags.output = requireValue(arg, value);
        index += 1;
        break;
      case "--code-samples":
        flags.codeSamples = true;
        break;
      case "--exclude-internal":
        convert.includeInternal = false;
        break;
      case "--bundle":
        flags.bundle = requireValue(arg, value);
        index += 1;
        break;
      case "--base":
        // "-" is a value here: the base document on standard input.
        flags.base = value === "-" ? value : requireValue(arg, value);
        index += 1;
        break;
      case "--all":
        flags.all = true;
        break;
      case "--allow":
        flags.allow.push(requireValue(arg, value));
        index += 1;
        break;
      case "--output-file":
        convert.outputFileName = requireValue(arg, value);
        index += 1;
        break;
      case "--name-prefix":
        convert.schemaNamePrefix = requireValue(arg, value);
        index += 1;
        break;
      case "--name-suffix":
        convert.schemaNameSuffix = requireValue(arg, value);
        index += 1;
        break;
      case "--operation-prefix":
        convert.operationNamePrefix = requireValue(arg, value);
        index += 1;
        break;
      case "--operation-suffix":
        convert.operationNameSuffix = requireValue(arg, value);
        index += 1;
        break;
      case "--no-types":
        convert.includeInferredTypes = false;
        break;
      case "--no-route-map":
        convert.includeRouteMap = false;
        break;
      case "--include-client":
        convert.includeClient = true;
        break;
      case "--include-server":
        convert.includeServer = true;
        break;
      case "--no-server-examples":
        convert.includeServerExamples = false;
        break;
      case "--include-mcp":
        convert.includeMcp = true;
        break;
      case "--include-mcp-worker":
        convert.includeMcpWorker = true;
        break;
      case "--include-mcp-oauth":
        convert.includeMcpOauth = true;
        break;
      case "--client-validation": {
        const mode = requireValue(arg, value);
        index += 1;
        if (mode !== "full" && mode !== "none") {
          throw new Error(`--client-validation must be full or none, got: ${mode}`);
        }
        convert.clientValidation = mode;
        break;
      }
      case "--no-descriptions":
        convert.includeDescriptions = false;
        break;
      case "--no-pure":
        convert.pureAnnotations = false;
        break;
      case "--include-tag":
        convert.includeTags = [...(convert.includeTags ?? []), requireValue(arg, value)];
        index += 1;
        break;
      case "--exclude-tag":
        convert.excludeTags = [...(convert.excludeTags ?? []), requireValue(arg, value)];
        index += 1;
        break;
      case "--operation":
        convert.operationIds = [...(convert.operationIds ?? []), requireValue(arg, value)];
        index += 1;
        break;
      case "--only-mcp":
        convert.onlyMcp = true;
        break;
      case "--no-operation-types":
        convert.includeOperationTypes = false;
        break;
      case "--no-security-validators":
        convert.includeSecurityValidators = false;
        break;
      case "--no-metadata":
        convert.includeDocumentMetadata = false;
        break;
      case "--single-file":
        convert.outputMode = "singleFile";
        break;
      case "--strict-objects":
        convert.strictObjects = true;
        break;
      case "--media-type":
        convert.mediaTypes = [...(convert.mediaTypes ?? []), requireValue(arg, value)];
        index += 1;
        break;
      case "--exclude-deprecated":
        convert.includeDeprecated = false;
        break;
      case "--include-default-values":
        convert.includeDefaultValues = true;
        break;
      case "--custom-format": {
        const raw = requireValue(arg, value);
        index += 1;
        const equals = raw.indexOf("=");
        const hash = equals === -1 ? -1 : raw.indexOf("#", equals + 1);
        if (equals === -1 || hash === -1) {
          throw new Error(`--custom-format must be name=module#import, got: ${raw}`);
        }
        convert.customFormats = {
          ...convert.customFormats,
          [raw.slice(0, equals)]: { module: raw.slice(equals + 1, hash), import: raw.slice(hash + 1) },
        };
        break;
      }
      case "--fail-on-warning":
        flags.failOnWarning = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (flags.command !== "diff" && (flags.base !== undefined || flags.all || flags.allow.length > 0)) {
    throw new Error("--base, --all and --allow belong to sdksmith diff");
  }
  return flags;
}

/** The command line over the config file: where things are, and the options to generate with. */
interface Settings {
  input: string;
  output?: string;
  bundle?: string;
  codeSamples?: boolean;
  failOnWarning: boolean;
  convert: ConvertOpenApiToZodOptions;
  config: SdksmithConfig;
}

// A path in the config file is relative to that file; it is shown (in lint output, say) relative to where sdksmith runs.
function configPath(directory: string, path: string | undefined): string | undefined {
  return path === undefined ? undefined : relative(process.cwd(), resolve(directory, path)) || ".";
}

async function resolveSettings(flags: CliFlags): Promise<Settings> {
  const loaded =
    flags.noConfig && flags.config === undefined ? undefined : await loadConfigFile(flags.config, process.cwd());
  const config = loaded?.config ?? {};
  const directory = loaded?.directory ?? process.cwd();
  const { input, output, bundle, failOnWarning, singleFile, outputFile, lint: _lint, diff: _diff, ...options } = config;
  const convert: ConvertOpenApiToZodOptions = {
    ...options,
    outputMode: options.outputMode ?? (singleFile === undefined ? undefined : singleFile ? "singleFile" : "multiFile"),
    outputFileName: options.outputFileName ?? outputFile,
    ...flags.convert,
    customFormats: { ...options.customFormats, ...flags.convert.customFormats },
  };
  const resolvedInput = flags.input ?? configPath(directory, input);
  if (!resolvedInput) {
    throw new Error("--input is required");
  }
  return {
    input: resolvedInput,
    output: flags.output ?? configPath(directory, output),
    codeSamples: flags.codeSamples,
    bundle: flags.bundle ?? configPath(directory, bundle),
    failOnWarning: flags.failOnWarning ?? failOnWarning ?? false,
    convert,
    config: { ...config, diff: { ...config.diff, base: configPath(directory, config.diff?.base) } },
  };
}

// A bundle written into the directory it was joined from must not be read back as one of its files.
function loadOptions(settings: Settings): { exclude: string[] } {
  return { exclude: settings.bundle === undefined ? [] : [settings.bundle] };
}

async function generate(settings: Settings): Promise<void> {
  if (!settings.output && !settings.bundle) {
    throw new Error("--output is required");
  }
  if (settings.codeSamples && !settings.bundle) {
    throw new Error("--code-samples requires --bundle");
  }
  const input = await loadOpenApiDocument(settings.input, loadOptions(settings));
  const object = asRecord(input);
  const document = settings.convert.includeInternal === false && object ? publicDocument(object) : input;
  const result =
    settings.output || settings.codeSamples || settings.convert.includeInternal === false
      ? generateSdk(document, { ...settings.convert, includeInternal: true }, settings.codeSamples)
      : undefined;
  if (settings.bundle) {
    await mkdir(dirname(settings.bundle), { recursive: true });
    await writeFile(settings.bundle, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  }
  if (!result) {
    return;
  }
  if (settings.output) {
    const { output } = settings;

    await mkdir(output, { recursive: true });
    await Promise.all(
      result.outputs.map(async (file) => {
        const filePath = join(output, file.path);
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, file.contents, "utf8");
      }),
    );
  }
  for (const item of result.diagnostics) {
    process.stderr.write(`${item.level} ${item.code} ${item.path ?? "-"} ${item.message}\n`);
  }

  const hasErrors = result.diagnostics.some((item) => item.level === "error");
  const hasWarnings = result.diagnostics.some((item) => item.level === "warning");
  process.exitCode = hasErrors || (settings.failOnWarning && hasWarnings) ? 1 : 0;
}

async function lint(settings: Settings): Promise<void> {
  if (!settings.config.lint) {
    throw new Error("sdksmith lint needs rules: add a `lint` option to the config file");
  }
  const source = await loadOpenApiSource(settings.input, loadOptions(settings));
  const issues = lintOpenApiDocument(source.document, settings.config.lint, source);
  for (const issue of issues) {
    process.stdout.write(`${issue.file ?? settings.input}: ${issue.path}: [${issue.rule}] ${issue.message}\n`);
  }
  if (issues.length > 0) {
    process.stderr.write(`${issues.length} lint ${issues.length === 1 ? "issue" : "issues"}\n`);
    process.exitCode = 1;
  }
}

async function readStandardInput(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString("utf8");
}

// "response.property.removed@#/components/schemas/Pet" allows that change under that pointer; a code may end in "*".
function isAllowed(change: ApiChange, allow: string[]): boolean {
  return allow.some((entry) => {
    const at = entry.indexOf("@");
    const code = at < 0 ? entry : entry.slice(0, at);
    const codeMatches = code.endsWith("*") ? change.code.startsWith(code.slice(0, -1)) : change.code === code;
    const pointer = entry.slice(at + 1);
    return codeMatches && (at < 0 || change.path === pointer || change.path.startsWith(`${pointer}/`));
  });
}

async function diff(flags: CliFlags, settings: Settings): Promise<void> {
  const base = flags.base ?? settings.config.diff?.base;
  if (!base) {
    throw new Error("--base is required");
  }
  const before =
    base === "-" ? parseOpenApiText(await readStandardInput(), "standard input") : await loadOpenApiDocument(base);
  const after = await loadOpenApiDocument(settings.input, loadOptions(settings));
  const allow = [...(settings.config.diff?.allow ?? []), ...flags.allow];
  const counts = { breaking: 0, allowed: 0, compatible: 0 };
  for (const change of diffOpenApiDocuments(before, after)) {
    const status = change.level === "compatible" ? "compatible" : isAllowed(change, allow) ? "allowed" : "breaking";
    counts[status] += 1;
    if (status !== "compatible" || flags.all) {
      process.stdout.write(`${status} ${change.code} ${change.path} ${change.message}\n`);
    }
  }
  const allowed = counts.allowed > 0 ? ` (and ${counts.allowed} allowed)` : "";
  process.stderr.write(`${counts.breaking} breaking${allowed}, ${counts.compatible} compatible\n`);
  process.exitCode = counts.breaking > 0 ? 1 : 0;
}

async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.command === "help") {
    process.stdout.write(usage);
    return;
  }
  if (flags.command === "version") {
    process.stdout.write(`${await readPackageVersion()}\n`);
    return;
  }
  const settings = await resolveSettings(flags);
  if (flags.command === "lint") {
    await lint(settings);
  } else if (flags.command === "diff") {
    await diff(flags, settings);
  } else {
    await generate(settings);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
