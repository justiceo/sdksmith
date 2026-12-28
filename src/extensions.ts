import type { NameMaps, ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic, diagnostic } from "./diagnostics.js";
import { asRecord, jsonLiteral, propertyKey, sanitizeIdentifier, unescapePointer } from "./emit.js";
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
