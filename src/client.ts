import type { ClientFunction } from "./client-index.js";
import type { ResolvedOptions } from "./core.js";
import type { ConversionDiagnostic } from "./diagnostics.js";
import { literalObjectExpression, objectExpression, operationBaseName, pureExpression, uniqueName } from "./emit.js";
import type { OperationEntry, OperationsResult } from "./operations.js";

// Single-file output shares one scope, so client functions can't take the runtime's exported names.
const runtimeExportNames = ["createClient", "createServer", "accept", "skip", "reject", "serverToResponse"];

export interface ClientFunctionsResult {
  lines: string[];
  /** Each operation's function, by the name it is exported under. */
  functions: ClientFunction[];
}

export function convertClientFunctions(
  operations: OperationsResult,
  shared: { options: ResolvedOptions; diagnostics: ConversionDiagnostic[] },
): ClientFunctionsResult {
  const suffix = shared.options.operationNameSuffix;
  const validate = shared.options.clientValidation !== "none";
  const usedNames = new Map<string, number>(runtimeExportNames.map((name) => [name, 1]));
  const entries = operations.entries.map((entry) => {
    const { exportName } = entry;
    const stripped = operationBaseName(exportName, suffix);
    const base = stripped !== exportName ? stripped : `${stripped}Client`;
    const fnName = uniqueName(base, usedNames, `client/${exportName}`, shared.diagnostics);
    return { fnName, exportName, entry };
  });

  const lines: string[] = [];
  for (const { fnName, exportName, entry } of entries) {
    // Without validation, requests run from a schema-free copy; the types still come from the operation.
    const runtimeOperation = validate ? exportName : `${fnName}Metadata`;
    if (!validate) {
      lines.push("");
      lines.push(
        `const ${runtimeOperation} = ${pureExpression(`${clientMetadataExpression(entry)} as const`, shared.options)};`,
      );
    }
    const operationType = `typeof ${exportName}`;
    const returnType = `Promise<ClientReturn<C, ClientResponseData<${operationType}["responses"]>, ClientErrorData<${operationType}["responses"]>>>`;
    lines.push("");
    lines.push(
      `export async function ${fnName}<const C extends ClientConfig>(config: C, input: ClientOperationInput<${operationType}["request"]> = {}, options?: ClientOptions): ${returnType} {`,
    );
    lines.push(`  return clientCall(config, ${runtimeOperation}, input, options) as ${returnType};`);
    lines.push("}");
  }

  lines.push("");
  lines.push("export function createClient<const C extends ClientConfig>(config: C) {");
  lines.push("  return {");
  for (const { fnName, exportName } of entries) {
    lines.push(
      `    ${fnName}: (input?: ClientOperationInput<typeof ${exportName}["request"]>, options?: ClientOptions) => ${fnName}(config, input, options),`,
    );
  }
  lines.push("  };");
  lines.push("}");

  return { lines, functions: entries.map(({ fnName, entry }) => ({ name: fnName, entry })) };
}

function clientMetadataExpression(entry: OperationEntry): string {
  const properties: Record<string, string> = {
    operationId: JSON.stringify(entry.operationId),
    method: JSON.stringify(entry.method),
    path: JSON.stringify(entry.pathKey),
  };
  if (entry.security.length > 0) {
    properties.security = literalObjectExpression(entry.security, 0);
  }
  if (entry.idempotencyKey) {
    properties.idempotencyKey = "true";
  }
  properties.request = entry.serialization ? `{ serialization: ${entry.serialization} }` : "{}";
  if (entry.streams) {
    properties.streams = literalObjectExpression(entry.streams, 0);
  }
  properties.statuses = literalObjectExpression(entry.statuses, 0);
  return objectExpression(properties, 0);
}
