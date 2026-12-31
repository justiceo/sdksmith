#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { configPath, loadConfigFile } from "./config-file.js";
import { diffOpenApiDocuments } from "./diff.js";
import { asRecord } from "./emit.js";
import { publicDocument } from "./filter.js";
import { convertOpenApiToZod } from "./index.js";
import { lintOpenApiDocument } from "./lint.js";
import { loadOpenApiDocument, loadOpenApiSource, parseOpenApiText } from "./loader.js";
import { readPackageVersion } from "./version.js";
const usage = `Usage: sdksmith --input <path> --output <dir> [options]
       sdksmith lint [--input <path>]
       sdksmith diff --base <path|-> [--input <path>] [--all] [--allow <code>[@<pointer>]]
       sdksmith test [suite] [options]

Convert an OpenAPI 3.0.x, 3.1.x or 3.2.x YAML/JSON document into Zod 4 validators.
lint checks the document against the config file's rules; diff lists what changed since --base.
test runs cases made from the document against an API; see sdksmith test --help.

Options also come from sdksmith.config.{ts,mts,js,mjs,json} in the working directory; a flag overrides it.

Required (here or in the config file):
  --input <path>              OpenAPI YAML or JSON file, or a directory of them to join into one document.
  --output <dir>              Directory for generated files. Not needed when only --bundle is wanted.

Options:
  --config <path>             Config file to use instead of the working directory's sdksmith.config.*.
  --no-config                 Ignore the working directory's config file.
  --bundle <file>             Also write the whole document, joined, as one JSON file.
  --overlay <file>            Apply an Overlay document to the input before anything reads it. Repeatable, in order.
  --exclude-internal          Remove x-internal items from output and bundle.
  --output-file <name>        Generated file name for --single-file. Default: schemas.ts.
  --name-prefix <value>       Prefix for component schema exports.
  --name-suffix <value>       Suffix for component schema exports. Default: Schema.
  --operation-prefix <value>  Prefix for operation exports.
  --operation-suffix <value>  Suffix for operation exports. Default: Operation.
  --no-types                  Skip inferred schema type exports.
  --no-route-map              Skip the aggregate routes export.
  --include-client            Emit a typed fetch-based client SDK (api/client.ts).
  --include-client-index      Emit an index of the client's functions for coding agents (api/client.md; implies the client).
  --include-server            Emit a typed server stub with handler registration and test helpers (api/server.ts).
  --no-server-examples        With --include-server: leave out the per-operation examples (and so inject() and mock).
  --include-server-auth       Emit verifiers for API keys, basic, cookies and JWTs (api/server-auth.ts; implies the server).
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
function isFlag(value) {
    return value === undefined || value.startsWith("-");
}
function requireValue(arg, value) {
    if (value === undefined || isFlag(value)) {
        throw new Error(`${arg} requires a value`);
    }
    return value;
}
const commands = ["generate", "lint", "diff"];
function parseArgs(argv) {
    if (argv.includes("--help") || argv.includes("-h")) {
        return { command: "help" };
    }
    if (argv.includes("--version") || argv.includes("-v")) {
        return { command: "version" };
    }
    const named = commands.find((command) => command === argv[0]);
    const convert = {};
    const flags = { command: named ?? "generate", noConfig: false, convert, all: false, allow: [] };
    for (let index = named ? 1 : 0; index < argv.length; index += 1) {
        const arg = argv[index];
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
            case "--exclude-internal":
                convert.includeInternal = false;
                break;
            case "--bundle":
                flags.bundle = requireValue(arg, value);
                index += 1;
                break;
            case "--overlay":
                flags.overlays = [...(flags.overlays ?? []), requireValue(arg, value)];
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
            case "--include-client-index":
                convert.includeClientIndex = true;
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
            case "--include-server-auth":
                convert.includeServerAuth = true;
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
async function resolveSettings(flags) {
    const loaded = flags.noConfig && flags.config === undefined ? undefined : await loadConfigFile(flags.config, process.cwd());
    const config = loaded?.config ?? {};
    const directory = loaded?.directory ?? process.cwd();
    const { input, output, bundle, overlays = [], failOnWarning, singleFile, outputFile, lint: _lint, diff: _diff, test: _test, ...options } = config;
    const convert = {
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
        bundle: flags.bundle ?? configPath(directory, bundle),
        overlays: flags.overlays ?? overlays.map((file) => configPath(directory, file)),
        failOnWarning: flags.failOnWarning ?? failOnWarning ?? false,
        convert,
        config: { ...config, diff: { ...config.diff, base: configPath(directory, config.diff?.base) } },
    };
}
function printDiagnostics(diagnostics) {
    for (const item of diagnostics) {
        process.stderr.write(`${item.level} ${item.code} ${item.path ?? "-"} ${item.message}\n`);
    }
}
/** The input with the overlays applied. Says which of their actions changed nothing. */
async function loadInput(settings) {
    const source = await loadOpenApiSource(settings.input, {
        // A bundle written into the directory it was joined from must not be read back as one of its files.
        exclude: settings.bundle === undefined ? [] : [settings.bundle],
        overlays: settings.overlays,
    });
    printDiagnostics(source.warnings);
    if (settings.failOnWarning && source.warnings.length > 0) {
        process.exitCode = 1;
    }
    return source;
}
async function generate(settings) {
    if (!settings.output && !settings.bundle) {
        throw new Error("--output is required");
    }
    const { document: input, warnings } = await loadInput(settings);
    const object = asRecord(input);
    const document = settings.convert.includeInternal === false && object ? publicDocument(object) : input;
    const result = settings.output || settings.convert.includeInternal === false
        ? convertOpenApiToZod(document, { ...settings.convert, includeInternal: true })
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
        await Promise.all(result.outputs.map(async (file) => {
            const filePath = join(output, file.path);
            await mkdir(dirname(filePath), { recursive: true });
            await writeFile(filePath, file.contents, "utf8");
        }));
    }
    printDiagnostics(result.diagnostics);
    const hasErrors = result.diagnostics.some((item) => item.level === "error");
    const hasWarnings = warnings.length > 0 || result.diagnostics.some((item) => item.level === "warning");
    process.exitCode = hasErrors || (settings.failOnWarning && hasWarnings) ? 1 : 0;
}
async function lint(settings) {
    if (!settings.config.lint) {
        throw new Error("sdksmith lint needs rules: add a `lint` option to the config file");
    }
    const source = await loadInput(settings);
    const issues = lintOpenApiDocument(source.document, settings.config.lint, source);
    for (const issue of issues) {
        process.stdout.write(`${issue.file ?? settings.input}: ${issue.path}: [${issue.rule}] ${issue.message}\n`);
    }
    if (issues.length > 0) {
        process.stderr.write(`${issues.length} lint ${issues.length === 1 ? "issue" : "issues"}\n`);
        process.exitCode = 1;
    }
}
async function readStandardInput() {
    const chunks = [];
    for await (const chunk of process.stdin) {
        chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
}
// "response.property.removed@#/components/schemas/Pet" allows that change under that pointer; a code may end in "*".
function isAllowed(change, allow) {
    return allow.some((entry) => {
        const at = entry.indexOf("@");
        const code = at < 0 ? entry : entry.slice(0, at);
        const codeMatches = code.endsWith("*") ? change.code.startsWith(code.slice(0, -1)) : change.code === code;
        const pointer = entry.slice(at + 1);
        return codeMatches && (at < 0 || change.path === pointer || change.path.startsWith(`${pointer}/`));
    });
}
async function diff(flags, settings) {
    const base = flags.base ?? settings.config.diff?.base;
    if (!base) {
        throw new Error("--base is required");
    }
    const before = base === "-" ? parseOpenApiText(await readStandardInput(), "standard input") : await loadOpenApiDocument(base);
    const after = (await loadInput(settings)).document;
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
    if (counts.breaking > 0) {
        process.exitCode = 1;
    }
}
async function main() {
    const argv = process.argv.slice(2);
    if (argv[0] === "test" && !argv.includes("--version")) {
        // Loaded here so that the other commands do not wait for the test runner.
        const { runTestCommand } = await import("./testing/cli.js");
        await runTestCommand(argv.slice(1));
        return;
    }
    const flags = parseArgs(argv);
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
    }
    else if (flags.command === "diff") {
        await diff(flags, settings);
    }
    else {
        await generate(settings);
    }
}
main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
});
