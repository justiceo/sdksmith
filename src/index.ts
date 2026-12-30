import { convertClientFunctions } from "./client.js";
import { clientHelperCode } from "./client-helper.js";
import { clientIndex } from "./client-index.js";
import { convertReusableComponents, metadataExpression } from "./components.js";
import {
  type ConvertOpenApiToZodOptions,
  getSchemas,
  type HelperName,
  isSupportedOpenApiVersion,
  openApiDialect,
  resolveOptions,
} from "./core.js";
import { type ConversionDiagnostic, diagnostic } from "./diagnostics.js";
import {
  asRecord,
  buildNames,
  customFormatImportLines,
  escapePointer,
  helperCode,
  pureExpression,
  usedIdentifiers,
} from "./emit.js";
import { enumDeclarations, tagsOf } from "./extensions.js";
import { filterDocument, publicDocument } from "./filter.js";
import { convertMcpFunctions, mcpWorkerLines } from "./mcp.js";
import { mcpHelperCode } from "./mcp-helper.js";
import { mcpOauthLines } from "./mcp-oauth.js";
import { convertOperations } from "./operations.js";
import { hoistReferences } from "./references.js";
import { routeHelperCode } from "./route-helper.js";
import { componentHasCycle, convertSchema, findCycleEdges } from "./schema.js";
import { convertServerFunctions } from "./server.js";
import { serverAuthLines } from "./server-auth.js";
import { serverHelperCode } from "./server-helper.js";

export { defineConfig, type SdksmithConfig } from "./config.js";
export type { ConvertOpenApiToZodOptions, CustomFormat } from "./core.js";
export type { ConversionDiagnostic } from "./diagnostics.js";
export { type ApiChange, diffOpenApiDocuments } from "./diff.js";
export { type JoinConflict, type JoinedDocument, JoinError, type JoinPart, joinOpenApiDocuments } from "./join.js";
export {
  type LintContext,
  type LintIssue,
  type LintOperation,
  type LintReport,
  type LintRule,
  type LintRules,
  type LintSource,
  lintOpenApiDocument,
} from "./lint.js";

export interface GeneratedOutput {
  path: string;
  contents: string;
}

export interface ConversionResult {
  outputs: GeneratedOutput[];
  diagnostics: ConversionDiagnostic[];
}

const generatedBanner = "// AUTO-GENERATED FILE. DO NOT EDIT.";

function generatedFile(lines: string[]): string {
  return `${generatedBanner}\n\n${lines.join("\n")}\n`;
}

const helperExportNames = [
  "__sdksmithCel",
  "__sdksmithStableJson",
  "__sdksmithOneOf",
  "__sdksmithDiscriminator",
  "__sdksmithUniqueItems",
  "__sdksmithPropertyNames",
  "__sdksmithPatternProperties",
  "__sdksmithContains",
  "__sdksmithConditional",
  "__sdksmithDependentRequired",
  "__sdksmithDependentSchemas",
];

export function convertOpenApiToZod(document: unknown, options: ConvertOpenApiToZodOptions = {}): ConversionResult {
  const resolved = resolveOptions(options);
  const diagnostics: ConversionDiagnostic[] = [];
  const input = asRecord(document);
  const rawDocument = input && !resolved.includeInternal ? publicDocument(input) : input;
  const documentObject = rawDocument
    ? filterDocument(hoistReferences(rawDocument, diagnostics), resolved, diagnostics)
    : undefined;
  const dialect = openApiDialect(documentObject?.openapi);
  const helpers = new Set<HelperName>();
  const customFormatsUsed = new Set<string>();

  if (!documentObject || !isSupportedOpenApiVersion(documentObject.openapi)) {
    diagnostics.push({
      level: "error",
      code: "invalid.openapiVersion",
      path: "#/openapi",
      message: "OpenAPI version must start with 3.0., 3.1. or 3.2.",
    });
  }

  const schemas = getSchemas(documentObject);
  if (Object.keys(schemas).length === 0) {
    diagnostics.push(
      diagnostic("empty.componentsSchemas", "No component schemas were found.", "#/components/schemas", resolved),
    );
  }
  const paths = asRecord(documentObject?.paths) ?? {};
  if (Object.keys(paths).length === 0 && !Object.keys(asRecord(documentObject?.webhooks) ?? {}).length) {
    diagnostics.push(diagnostic("empty.paths", "No paths were found.", "#/paths", resolved));
  }

  const componentNames = Object.keys(schemas).sort();
  const names = buildNames(componentNames, resolved, diagnostics);
  const cycles = findCycleEdges(schemas);
  const schemaLines: string[] = [];

  if (resolved.includeDocumentMetadata) {
    schemaLines.push("");
    schemaLines.push(
      `export const openApiMetadata = ${metadataExpression(documentObject, diagnostics, resolved)} as const;`,
    );
  }
  const schemaTags = Object.fromEntries(
    componentNames.map((name) => [name, tagsOf(schemas[name])] as const).filter(([, tags]) => tags.length),
  );
  if (Object.keys(schemaTags).length) {
    schemaLines.push("", `export const schemaTags = ${JSON.stringify(schemaTags)} as const;`);
  }
  schemaLines.push(...enumDeclarations(documentObject ?? {}, names, resolved, diagnostics));
  const helperInsertIndex = schemaLines.length;

  for (const componentName of componentNames) {
    schemaLines.push("");
    const schemaName = names.schemaNames.get(componentName)!;
    const expression = convertSchema(schemas[componentName], {
      path: `#/components/schemas/${escapePointer(componentName)}`,
      componentName,
      schemas,
      names,
      cycles,
      dialect,
      helpers,
      customFormatsUsed,
      diagnostics,
      options: resolved,
      inProperty: false,
      depth: { current: 0 },
    });
    const annotation = componentHasCycle(componentName, cycles) ? ": z.ZodTypeAny" : "";
    schemaLines.push(`export const ${schemaName}${annotation} = ${pureExpression(expression, resolved)};`);
    if (resolved.includeInferredTypes) {
      schemaLines.push(`export type ${names.typeNames.get(componentName)!} = z.infer<typeof ${schemaName}>;`);
    }
  }

  const reusable = convertReusableComponents(documentObject, {
    components: asRecord(documentObject?.components) ?? {},
    schemas,
    names,
    cycles,
    dialect,
    helpers,
    customFormatsUsed,
    diagnostics,
    options: resolved,
  });
  schemaLines.push(...reusable.lines);

  const operationContext = {
    components: asRecord(documentObject?.components) ?? {},
    schemas,
    names,
    cycles,
    dialect,
    helpers,
    customFormatsUsed,
    diagnostics,
    options: resolved,
    reusableNames: reusable,
    securityNames: reusable.securityNames,
  };
  const operations = convertOperations(documentObject, operationContext);
  const hooks = convertOperations(documentObject, operationContext, "webhooks", operations.exportNames);
  operations.lines.push(...hooks.lines);
  const hasWebhooks = hooks.exportNames.length > 0;
  const routerImports = [...(resolved.includeRouteMap ? operations.exportNames : []), ...hooks.exportNames];
  const routerCode = () => [
    "",
    ...(resolved.includeRouteMap ? [`export const routes = [${operations.exportNames.join(", ")}] as const;`] : []),
    ...(hasWebhooks ? [`export const webhooks = [${hooks.exportNames.join(", ")}] as const;`] : []),
    ...routeHelperCode(resolved.includeRouteMap, hasWebhooks),
  ];

  const hasStreams = operations.entries.some((entry) => entry.streams);
  const wantsServer = resolved.includeServer || resolved.includeServerAuth;
  const includeServer = wantsServer && resolved.includeRouteMap;
  if (wantsServer && !resolved.includeRouteMap) {
    diagnostics.push({
      level: "error",
      code: "invalid.serverWithoutRouteMap",
      path: "#",
      message: "The server stub dispatches through the route map; enable includeRouteMap to generate it.",
    });
  }
  // The MCP server calls the API through the generated client, so it brings the client along.
  const includeMcp = resolved.includeMcp || resolved.includeMcpWorker;
  const includeClient = resolved.includeClient || includeMcp || resolved.includeClientIndex;
  const mcp = includeMcp
    ? convertMcpFunctions(operations, documentObject, { options: resolved, diagnostics })
    : undefined;
  const mcpLines = () => [...mcpHelperCode(), ...(mcp?.lines ?? [])];
  const clientFunctions = includeClient
    ? convertClientFunctions(operations, { options: resolved, diagnostics })
    : undefined;
  const clientIndexOutput = (path: string, modules: { client: string; schema: string }): GeneratedOutput[] =>
    clientFunctions && resolved.includeClientIndex
      ? [
          {
            path,
            contents: clientIndex(
              clientFunctions.functions,
              { document: documentObject, names, options: resolved },
              modules,
            ),
          },
        ]
      : [];

  const serverShared = { components: asRecord(documentObject?.components) ?? {}, schemas, options: resolved };

  if (resolved.outputMode === "singleFile") {
    const lines = ['import * as z from "zod";', ...schemaLines, ...operations.lines];

    if (resolved.includeRouteMap || hasWebhooks) {
      lines.push(...routerCode());
    }

    if (includeServer) {
      lines.push("");
      lines.push(...serverHelperCode(hasStreams));
      lines.push(...convertServerFunctions(operations, serverShared).lines);
    }

    if (clientFunctions) {
      lines.push("");
      lines.push(...clientHelperCode(resolved.clientValidation, hasStreams));
      lines.push(...clientFunctions.lines);
    }

    if (includeMcp) {
      lines.push("");
      lines.push(...mcpLines());
    }

    if (helpers.size > 0) {
      lines.splice(helperInsertIndex + 1, 0, ...helperCode(helpers));
    }

    const customFormatLines = customFormatImportLines(resolved.customFormats, customFormatsUsed, lines.join("\n"));
    if (customFormatLines.length > 0) {
      lines.splice(1, 0, ...customFormatLines);
    }

    const singleFileOutputs: GeneratedOutput[] = [{ path: resolved.outputFileName, contents: generatedFile(lines) }];
    const directoryEnd = resolved.outputFileName.lastIndexOf("/") + 1;
    const outputDirectory = resolved.outputFileName.slice(0, directoryEnd);
    const module = `./${resolved.outputFileName.slice(directoryEnd).replace(/\.[cm]?tsx?$/, "")}`;
    singleFileOutputs.push(...clientIndexOutput(`${outputDirectory}client.md`, { client: module, schema: module }));
    if (includeServer && resolved.includeServerAuth) {
      singleFileOutputs.push({
        path: `${outputDirectory}server-auth.ts`,
        contents: generatedFile(serverAuthLines(module)),
      });
    }

    if (resolved.includeMcpWorker) {
      singleFileOutputs.push({
        path: `${outputDirectory}mcp-worker.ts`,
        contents: generatedFile(mcpWorkerLines(module)),
      });
    }

    if (resolved.includeMcpOauth) {
      singleFileOutputs.push({
        path: `${outputDirectory}mcp-oauth.ts`,
        contents: generatedFile(mcpOauthLines(documentObject)),
      });
    }

    return { outputs: singleFileOutputs, diagnostics };
  }

  const schemaOutputLines = ['import * as z from "zod";'];
  if (helpers.size > 0) {
    schemaOutputLines.push(...helperCode(helpers, true));
  }
  schemaOutputLines.push(...schemaLines);
  const schemaCustomFormatLines = customFormatImportLines(
    resolved.customFormats,
    customFormatsUsed,
    schemaLines.join("\n"),
  );
  if (schemaCustomFormatLines.length > 0) {
    schemaOutputLines.splice(1, 0, ...schemaCustomFormatLines);
  }

  const schemaExportNames = [
    ...names.schemaNames.values(),
    ...[...names.enums.values()].flatMap((item) => (item.name ? [item.name] : [])),
    ...reusable.parameterNames.values(),
    ...reusable.requestBodyNames.values(),
    ...reusable.responseNames.values(),
    ...reusable.headerNames.values(),
  ];
  const operationsText = operations.lines.join("\n");
  const operationsImports = usedIdentifiers(operationsText, [...schemaExportNames, ...helperExportNames]);

  const operationsOutputLines = ['import * as z from "zod";'];
  if (operationsImports.length > 0) {
    operationsOutputLines.push(`import { ${operationsImports.join(", ")} } from "./schema";`);
  }
  const operationsCustomFormatLines = customFormatImportLines(
    resolved.customFormats,
    customFormatsUsed,
    operationsText,
  );
  operationsOutputLines.push(...operationsCustomFormatLines);
  operationsOutputLines.push(...operations.lines);

  const outputs: GeneratedOutput[] = [
    { path: "api/schema.ts", contents: generatedFile(schemaOutputLines) },
    { path: "api/operations.ts", contents: generatedFile(operationsOutputLines) },
  ];

  if (resolved.includeRouteMap || hasWebhooks) {
    const routerLines = ['import * as z from "zod";'];
    if (routerImports.length > 0) {
      routerLines.push(`import { ${routerImports.join(", ")} } from "./operations";`);
    }
    routerLines.push(...routerCode());
    outputs.push({ path: "api/router.ts", contents: generatedFile(routerLines) });
  }

  if (includeServer) {
    const serverLines = ['import * as z from "zod";'];
    if (operations.exportNames.length > 0) {
      serverLines.push(`import { ${operations.exportNames.join(", ")} } from "./operations";`);
    }
    serverLines.push('import { findRoute, parseRoute, type RouteRequest } from "./router";');
    serverLines.push(...serverHelperCode(hasStreams));
    serverLines.push(...convertServerFunctions(operations, serverShared).lines);
    outputs.push({ path: "api/server.ts", contents: generatedFile(serverLines) });
    if (resolved.includeServerAuth) {
      outputs.push({ path: "api/server-auth.ts", contents: generatedFile(serverAuthLines("./server")) });
    }
  }

  if (clientFunctions) {
    const clientBodyLines = [...clientHelperCode(resolved.clientValidation, hasStreams), ...clientFunctions.lines];
    const typesOnly = resolved.clientValidation === "none" ? "type " : "";
    const clientLines = [`import ${typesOnly}* as z from "zod";`];
    if (operations.exportNames.length > 0) {
      clientLines.push(`import ${typesOnly}{ ${operations.exportNames.join(", ")} } from "./operations";`);
    }
    clientLines.push(...clientBodyLines);
    outputs.push({ path: "api/client.ts", contents: generatedFile(clientLines) });
    outputs.push(...clientIndexOutput("api/client.md", { client: "./client", schema: "./schema" }));
  }

  if (includeMcp) {
    const mcpOutputLines = ['import * as z from "zod";'];
    const mcpExportNames = mcp?.exportNames ?? [];
    if (mcpExportNames.length > 0) {
      mcpOutputLines.push(`import { ${mcpExportNames.join(", ")} } from "./operations";`);
    }
    mcpOutputLines.push(
      'import { clientRequest, type ClientConfig, type ClientOperationInput, type ClientOperationShape } from "./client";',
    );
    mcpOutputLines.push(...mcpLines());
    outputs.push({ path: "api/mcp.ts", contents: generatedFile(mcpOutputLines) });
  }

  if (resolved.includeMcpWorker) {
    outputs.push({
      path: "api/mcp-worker.ts",
      contents: generatedFile(mcpWorkerLines("./mcp")),
    });
  }

  if (resolved.includeMcpOauth) {
    outputs.push({
      path: "api/mcp-oauth.ts",
      contents: generatedFile(mcpOauthLines(documentObject)),
    });
  }

  return { outputs, diagnostics };
}
