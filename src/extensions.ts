import { resolvePointer } from "./json.js";
import type { NameMaps, ResolvedOptions, SharedContext } from "./core.js";
import { clientEntries } from "./client.js";
import { type ConversionDiagnostic, diagnostic } from "./diagnostics.js";
import { asRecord, jsonLiteral, propertyKey, sanitizeIdentifier, unescapePointer } from "./emit.js";
import { operationExamples } from "./examples.js";
import type { OperationEntry, OperationsResult } from "./operations.js";
import { visitSchemas } from "./references.js";

export function tagsOf(value: unknown): string[] {
  const tags = asRecord(value)?.["x-tags"];
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [];
}

/** Emit enum constants before the schemas that reference them, including inline enums. */
export function enumDeclarations(
  document: Record<string, unknown>,
  names: NameMaps,
  options: ResolvedOptions,
  diagnostics: ConversionDiagnostic[],
): string[] {
  const lines: string[] = [];
  const used = new Set(names.schemaNames.values());
  visitSchemas(document, (schema, path) => {
    const values = schema.enum;
    if (!Array.isArray(values) || !values.length || names.enums.has(schema)) {
      return;
    }
    function list(key: string): string[] | undefined {
      const items = schema[key];
      if (items === undefined) {
        return undefined;
      }
      if (
        Array.isArray(items) &&
        items.length === schemaValues.length &&
        items.every((item) => typeof item === "string")
      ) {
        return items;
      }
      diagnostics.push(
        diagnostic(
          "unsupported.enumExtension",
          `${key} must contain one string per enum value. Ignoring it.`,
          `${path}/${key}`,
          options,
        ),
      );
      return undefined;
    }
    const schemaValues = values;
    const keys = list("x-enum-varnames");
    const descriptions = list("x-enum-descriptions");
    if (!keys && !descriptions) {
      return;
    }
    const details =
      descriptions && options.includeDescriptions
        ? values.map((value, i) => `${String(value)} — ${descriptions[i]}`).join("\n")
        : undefined;
    const description = [schema.description, details].filter((part) => typeof part === "string" && part).join("\n");
    names.enums.set(schema, { description });
    if (!keys) {
      return;
    }
    if (
      new Set(keys).size !== keys.length ||
      keys.some((key) => !key || key === "__proto__") ||
      !values.every((value) => typeof value === "string" || typeof value === "number")
    ) {
      diagnostics.push(
        diagnostic(
          "unsupported.enumExtension",
          "Named enums require unique non-empty names and string or numeric values.",
          path,
          options,
        ),
      );
      return;
    }
    const base = `${sanitizeIdentifier(
      path
        .replace(/^#\/components\/schemas\//, "")
        .split("/")
        .map(unescapePointer)
        .join("_"),
    )}Values`;
    let name = base;
    for (let i = 2; used.has(name); i++) {
      name = `${base}_${i}`;
    }
    used.add(name);
    names.enums.set(schema, { name, description });
    lines.push("", `export const ${name} = {`);
    keys.forEach((key, index) => {
      const text = descriptions?.[index];
      if (text && options.includeDescriptions) {
        lines.push(`  /** ${text.replaceAll("*/", "* /").replace(/\s+/g, " ")} */`);
      }
      lines.push(`  ${propertyKey(key)}: ${jsonLiteral(values[index])},`);
    });
    lines.push("} as const;");
  });
  return lines;
}

const sampleKeys = ["x-codeSamples", "x-code-samples"];
function samples(entry: OperationEntry): unknown[] {
  return sampleKeys.flatMap((key) => (Array.isArray(entry.operation[key]) ? entry.operation[key] : []));
}

export function sampleOutput(
  operations: OperationsResult,
  options: ResolvedOptions,
): { path: string; contents: string }[] {
  const entries = operations.entries
    .map((entry) => [entry.operationId, samples(entry)] as const)
    .filter(([, items]) => items.length);
  if (!entries.length) {
    return [];
  }
  const directory =
    options.outputMode === "singleFile"
      ? options.outputFileName.slice(0, options.outputFileName.lastIndexOf("/") + 1)
      : "api/";
  return [
    {
      path: `${directory}code-samples.ts`,
      contents: `// AUTO-GENERATED FILE. DO NOT EDIT.\n\nexport const codeSamples = ${JSON.stringify(Object.fromEntries(entries), null, 2)} as const;\n`,
    },
  ];
}

/** Only the CLI's private bundle copy is modified. */
export function addClientSamples(
  operations: OperationsResult,
  document: Record<string, unknown>,
  shared: Pick<SharedContext, "components" | "options" | "schemas">,
): void {
  const { options } = shared;
  const module =
    options.outputMode === "singleFile" ? `./${options.outputFileName.replace(/\.[cm]?tsx?$/, "")}` : "./api/client";
  const server = Array.isArray(document.servers) ? asRecord(document.servers[0])?.url : undefined;
  const baseUrl = typeof server === "string" ? server : "https://api.example.com";
  for (const { fnName, entry } of clientEntries(operations, options, [])) {
    if (samples(entry).some((sample) => /^(ts|typescript)$/i.test(String(asRecord(sample)?.lang)))) {
      continue;
    }
    const key = sampleKeys.find((key) => Array.isArray(entry.operation[key])) ?? sampleKeys[0]!;
    const request = operationExamples(entry, shared).request;
    const source = `import { createClient } from ${JSON.stringify(module)};\n\nconst client = createClient({ baseUrl: ${JSON.stringify(baseUrl)} });\nconst result = await client.${fnName}(${JSON.stringify(request, null, 2)});\n`;
    const target = asRecord(resolvePointer(document, entry.operationPath));
    if (!target) {
      continue;
    }
    const previous = target[key];
    target[key] = [...(Array.isArray(previous) ? previous : []), { lang: "TypeScript", source }];
  }
}
