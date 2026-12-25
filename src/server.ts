import type { SharedContext } from "./core.js";
import {
  asRecord,
  literalObjectExpression,
  objectExpression,
  operationBaseName,
  requirementSchemeNames,
  unescapePointer,
} from "./emit.js";
import { operationExamples } from "./examples.js";
import { inputPlanLiteral, inputTypeExpression } from "./input.js";
import type { OperationsResult } from "./operations.js";

export interface ServerFunctionsResult {
  lines: string[];
}

export function convertServerFunctions(
  operations: OperationsResult,
  shared: Pick<SharedContext, "components" | "schemas" | "options">,
): ServerFunctionsResult {
  const suffix = shared.options.operationNameSuffix;
  const operationProperties: Record<string, string> = {};
  const exampleProperties: Record<string, string> = {};
  const inputPlans: Record<string, string> = {};
  const bodyMediaTypes: Record<string, string> = {};
  const inputTypes: string[] = [];
  const schemeNames = new Set<string>();
  for (const entry of operations.entries) {
    // Export names are already unique and sanitized, and they share the suffix, so stripping it keeps them unique.
    const routeName = operationBaseName(entry.exportName, suffix);
    operationProperties[routeName] = entry.exportName;
    const examples = shared.options.includeServerExamples
      ? operationExamples(entry, shared)
      : { request: {}, responses: {} };
    exampleProperties[routeName] = objectExpression(
      {
        request: literalObjectExpression(examples.request, 0),
        responses: objectExpression(
          Object.fromEntries(
            Object.entries(examples.responses).map(([status, example]) => [
              status,
              literalObjectExpression(example, 0),
            ]),
          ),
          0,
        ),
      },
      0,
    );
    const mediaTypes = declaredBodyMediaTypes(entry.operation.requestBody, shared.components);
    if (mediaTypes.length > 0) {
      bodyMediaTypes[routeName] = literalObjectExpression(mediaTypes, 0);
    }
    const plan = inputPlanLiteral(entry.input);
    if (plan) {
      inputPlans[routeName] = literalObjectExpression(plan, 0);
    }
    inputTypes.push(`  ${JSON.stringify(routeName)}: ${inputTypeExpression(entry.input, entry.exportName)};`);
    for (const name of requirementSchemeNames(entry.security)) {
      schemeNames.add(name);
    }
  }
  const schemes = asRecord(shared.components.securitySchemes) ?? {};
  const sortedSchemeNames = [...schemeNames].sort();
  const schemeProperties: Record<string, string> = {};
  for (const name of sortedSchemeNames) {
    schemeProperties[name] = literalObjectExpression(securitySchemeInfo(schemes[name]), 0);
  }
  const schemeUnion = sortedSchemeNames.map((name) => JSON.stringify(name)).join(" | ");

  return {
    lines: [
      "",
      `export const serverOperations = ${objectExpression(operationProperties, 0)};`,
      "",
      ...(shared.options.includeServerExamples
        ? [
            "/** Example requests/responses per operation (explicit OpenAPI examples, otherwise synthesized from the schema). */",
            `export const serverExamples = ${objectExpression(exampleProperties, 0)};`,
          ]
        : [
            "/** Left out of this build (includeServerExamples: false): inject() sends only what it is given, and mock answers 501. */",
            "export const serverExamples: Record<string, ServerExample> = {};",
          ]),
      "",
      "/** Where each security scheme's credential is found. */",
      `export const serverSecuritySchemes: Record<string, ServerSecurityScheme> = ${objectExpression(schemeProperties, 0)};`,
      "",
      "// Operations whose flat input renames a parameter or nests the body (the rest spread an object body).",
      `const serverInputPlans: Record<string, ServerInputPlan> = ${objectExpression(inputPlans, 0)};`,
      "",
      "// The request body media types each operation declares, lowercased.",
      `const serverBodyMediaTypes: Record<string, readonly string[]> = ${objectExpression(bodyMediaTypes, 0)};`,
      "",
      "/** Each operation's flat input: path parameters, query and body merged, as parsed. */",
      inputTypes.length > 0
        ? `export type ServerInputs = {\n${inputTypes.join("\n")}\n};`
        : "export type ServerInputs = {};",
      `export type ServerSchemeName = ${schemeUnion || "never"};`,
      "export type ServerSecurity<App = undefined> = ServerSecurityMap<App, ServerSchemeName>;",
      "export type ServerHandlers<App = undefined, V = ServerSecurity<App>> = ServerHandlerMap<typeof serverOperations, ServerInputs, App, V>;",
      "export type ServerRoutes = ServerRouteMap<typeof serverOperations>;",
      "",
      "export function createServer<App = undefined, V extends ServerSecurity<App> = ServerSecurity<App>>(",
      "  options: ServerConfig<typeof serverOperations, ServerInputs, App, V> = {},",
      "): Server<typeof serverOperations> {",
      "  const tables = {",
      "    examples: serverExamples,",
      "    schemes: serverSecuritySchemes,",
      "    inputPlans: serverInputPlans,",
      "    bodyMediaTypes: serverBodyMediaTypes,",
      "  };",
      "  return serverCreate(serverOperations, tables, options as never);",
      "}",
    ],
  };
}

function declaredBodyMediaTypes(requestBody: unknown, components: Record<string, unknown>): string[] {
  let body = asRecord(requestBody);
  const prefix = "#/components/requestBodies/";
  if (typeof body?.$ref === "string" && body.$ref.startsWith(prefix)) {
    body = asRecord(asRecord(components.requestBodies)?.[unescapePointer(body.$ref.slice(prefix.length))]);
  }
  return Object.keys(asRecord(body?.content) ?? {}).map((mediaType) => mediaType.toLowerCase());
}

function securitySchemeInfo(scheme: unknown): Record<string, unknown> {
  const object = asRecord(scheme) ?? {};
  if (object.type === "apiKey") {
    const location = object.in === "query" || object.in === "cookie" ? object.in : "header";
    const name = typeof object.name === "string" ? object.name : "authorization";
    return { type: "apiKey", in: location, name: location === "header" ? name.toLowerCase() : name };
  }
  if (object.type === "http") {
    return { type: "http", scheme: typeof object.scheme === "string" ? object.scheme.toLowerCase() : "bearer" };
  }
  if (object.type === "oauth2" || object.type === "openIdConnect" || object.type === "mutualTLS") {
    return { type: object.type };
  }
  return { type: "mutualTLS" };
}
