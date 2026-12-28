import { celHelperCode } from "./cel-helper.js";
import type { CustomFormat, HelperName, NameMaps, ResolvedOptions } from "./core.js";
import type { ConversionDiagnostic } from "./diagnostics.js";

const reservedWords = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

// Bundlers keep top-level calls they can't prove side-effect free; a pure-annotated IIFE lets them drop unused constants.
export function pureExpression(expression: string, options: Pick<ResolvedOptions, "pureAnnotations">): string {
  return options.pureAnnotations && expression.includes("(") ? `/* @__PURE__ */ (() => (${expression}))()` : expression;
}

export function describeExpression(
  expression: string,
  description: unknown,
  options: Pick<ResolvedOptions, "includeDescriptions">,
): string {
  if (!options.includeDescriptions || typeof description !== "string" || description.trim() === "") {
    return expression;
  }
  return `${expression}.describe(${JSON.stringify(description)})`;
}

export function requirementSchemeNames(security: Iterable<unknown>): Set<string> {
  const names = new Set<string>();
  for (const requirement of security) {
    for (const name of Object.keys(asRecord(requirement) ?? {})) {
      names.add(name);
    }
  }
  return names;
}

export function helperCode(helpers: Set<HelperName>, exported = false): string[] {
  const lines: string[] = [];
  const keyword = exported ? "export const" : "const";
  if (helpers.has("cel")) {
    lines.push(...celHelperCode(keyword));
  }
  const needsStableJson = helpers.has("uniqueItems") || helpers.has("literal");
  if (needsStableJson) {
    lines.push(
      "",
      `${keyword} __sdksmithStableJson = (value: unknown): string => {`,
      '  if (value === null || typeof value !== "object") return JSON.stringify(value);',
      '  if (Array.isArray(value)) return `[${value.map((item) => __sdksmithStableJson(item)).join(",")}]`;',
      "  const object = value as Record<string, unknown>;",
      '  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${__sdksmithStableJson(object[key])}`).join(",")}}`;',
      "};",
    );
  }
  if (helpers.has("discriminator")) {
    lines.push(
      "",
      `${keyword} __sdksmithDiscriminator = <const S extends readonly z.ZodType[]>(key: string, branches: S, entries: [string, number][], fallback?: number): z.ZodType<z.output<S[number]>, z.input<S[number]>> => {`,
      "  const table = new Map(entries);",
      "  // Keep the union visible to JSON Schema while running only the selected parser.",
      "  const options = branches.map((branch, i) => z.preprocess((entry: {index: number; value: unknown}, ctx) => {",
      "    if (entry.index !== i) {",
      '      ctx.addIssue({ code: "custom", message: "Different discriminator branch." });',
      "      return z.NEVER;",
      "    }",
      "    return entry.value;",
      "  }, branch.catch((failure: z.core.$ZodCatchCtx) => {",
      "    // JSON Schema export probes the catch value without a parse failure.",
      "    return failure && new z.ZodError(failure.error.issues);",
      "  })));",
      "  // Carry the selected branch's issues through the union to retain their field paths.",
      "  const union = z.union(options).superRefine((value, ctx) => {",
      "    if (value instanceof z.ZodError) {",
      "      for (const issue of value.issues) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });",
      "    }",
      "  });",
      "  return z.preprocess((value: z.input<S[number]>, ctx) => {",
      '    const tag = value && typeof value === "object" && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;',
      "    const index = (tag === undefined ? undefined : table.get(String(tag))) ?? fallback;",
      "    if (index === undefined) {",
      '      ctx.addIssue({ code: "custom", path: [key], message: "Missing or unknown discriminator." });',
      "      return z.NEVER;",
      "    }",
      "    return {index, value};",
      "  }, union).nonoptional() as z.ZodType<z.output<S[number]>, z.input<S[number]>>;",
      "};",
    );
  }
  if (helpers.has("oneOf")) {
    lines.push(
      "",
      `${keyword} __sdksmithOneOf = (value: unknown, ctx: z.core.$RefinementCtx, schemas: z.ZodType[]): void => {`,
      "  let matches = 0;",
      "  for (const schema of schemas) {",
      "    if (schema.safeParse(value).success) matches += 1;",
      "  }",
      '  if (matches !== 1) ctx.addIssue({ code: "custom", message: "Expected exactly one schema to match." });',
      "};",
    );
  }
  if (helpers.has("uniqueItems")) {
    lines.push(
      "",
      `${keyword} __sdksmithUniqueItems = (items: unknown[], ctx: z.core.$RefinementCtx): void => {`,
      "  const seen = new Set<string>();",
      "  for (const item of items) {",
      "    const key = __sdksmithStableJson(item);",
      "    if (seen.has(key)) {",
      '      ctx.addIssue({ code: "custom", message: "Expected array items to be unique." });',
      "      return;",
      "    }",
      "    seen.add(key);",
      "  }",
      "};",
    );
  }
  if (helpers.has("propertyNames")) {
    lines.push(
      "",
      `${keyword} __sdksmithPropertyNames = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, schema: z.ZodType): void => {`,
      "  for (const key of Object.keys(value)) {",
      '    if (!schema.safeParse(key).success) ctx.addIssue({ code: "custom", path: [key], message: "Object property name did not match the required schema." });',
      "  }",
      "};",
    );
  }
  if (helpers.has("patternProperties")) {
    lines.push(
      "",
      `${keyword} __sdksmithPatternProperties = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, patterns: Array<[RegExp, z.ZodType]>): void => {`,
      "  for (const [key, child] of Object.entries(value)) {",
      "    for (const [pattern, schema] of patterns) {",
      '      if (pattern.test(key) && !schema.safeParse(child).success) ctx.addIssue({ code: "custom", path: [key], message: "Object property did not match its patternProperties schema." });',
      "    }",
      "  }",
      "};",
    );
  }
  if (helpers.has("contains")) {
    lines.push(
      "",
      `${keyword} __sdksmithContains = (items: unknown[], ctx: z.core.$RefinementCtx, schema: z.ZodType, min: number, max: number | undefined): void => {`,
      "  let matches = 0;",
      "  for (const item of items) {",
      "    if (schema.safeParse(item).success) matches += 1;",
      "  }",
      '  if (matches < min) ctx.addIssue({ code: "custom", message: `Expected at least ${min} matching array item(s).` });',
      '  if (max !== undefined && matches > max) ctx.addIssue({ code: "custom", message: `Expected at most ${max} matching array item(s).` });',
      "};",
    );
  }
  if (helpers.has("conditional")) {
    lines.push(
      "",
      `${keyword} __sdksmithConditional = (value: unknown, ctx: z.core.$RefinementCtx, ifSchema: z.ZodType, thenSchema: z.ZodType | undefined, elseSchema: z.ZodType | undefined): void => {`,
      "  const matched = ifSchema.safeParse(value).success;",
      '  if (matched && thenSchema && !thenSchema.safeParse(value).success) ctx.addIssue({ code: "custom", message: "Value did not match the conditional then schema." });',
      '  if (!matched && elseSchema && !elseSchema.safeParse(value).success) ctx.addIssue({ code: "custom", message: "Value did not match the conditional else schema." });',
      "};",
    );
  }
  if (helpers.has("dependentRequired")) {
    lines.push(
      "",
      `${keyword} __sdksmithDependentRequired = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, dependencies: Record<string, string[]>): void => {`,
      "  for (const [key, required] of Object.entries(dependencies)) {",
      "    if (!(key in value)) continue;",
      "    for (const requiredKey of required) {",
      '      if (!(requiredKey in value)) ctx.addIssue({ code: "custom", path: [requiredKey], message: `Property ${requiredKey} is required when ${key} is present.` });',
      "    }",
      "  }",
      "};",
    );
  }
  if (helpers.has("dependentSchemas")) {
    lines.push(
      "",
      `${keyword} __sdksmithDependentSchemas = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, schemas: Array<[string, z.ZodType]>): void => {`,
      "  for (const [key, schema] of schemas) {",
      '    if (key in value && !schema.safeParse(value).success) ctx.addIssue({ code: "custom", path: [key], message: `Object did not match dependent schema for ${key}.` });',
      "  }",
      "};",
    );
  }
  return lines;
}

export function customFormatImportLines(
  customFormats: Record<string, CustomFormat>,
  usedFormats: Set<string>,
  text: string,
): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const name of Array.from(usedFormats).sort()) {
    const customFormat = customFormats[name];
    if (!customFormat) {
      continue;
    }
    const key = `${customFormat.module}#${customFormat.import}`;
    if (seen.has(key)) {
      continue;
    }
    if (!new RegExp(`\\b${customFormat.import}\\b`).test(text)) {
      continue;
    }
    seen.add(key);
    lines.push(`import { ${customFormat.import} } from ${JSON.stringify(customFormat.module)};`);
  }
  return lines.sort();
}

export function zodObjectExpression(properties: Record<string, string>): string {
  const keys = Object.keys(properties).sort();
  if (keys.length === 0) {
    return "z.object({})";
  }
  return `z.object({\n${keys.map((key) => `  ${propertyKey(key)}: ${indentMultiline(properties[key], 2)},`).join("\n")}\n})`;
}

export function objectExpression(properties: Record<string, string>, indent: number): string {
  const keys = Object.keys(properties);
  if (keys.length === 0) {
    return "{}";
  }
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 2);
  return `{\n${keys.map((key) => `${childPad}${propertyKey(key)}: ${indentMultiline(properties[key], indent + 2)},`).join("\n")}\n${pad}}`;
}

export function literalObjectExpression(value: unknown, indent: number): string {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return arrayExpression(
      value.map((item) => literalObjectExpression(item, 0)),
      indent,
    );
  }
  const object = asRecord(value);
  if (!object) {
    return "undefined";
  }
  const entries: Record<string, string> = {};
  for (const key of Object.keys(object).sort()) {
    if (key.startsWith("x-")) {
      continue;
    }
    entries[key] = literalObjectExpression(object[key], 0);
  }
  return objectExpression(entries, indent);
}

export function arrayLiteral(values: string[]): string {
  return `[${values.join(", ")}]`;
}

export function arrayExpression(values: string[], indent: number): string {
  if (values.length === 0) {
    return "[]";
  }
  if (values.every((value) => !value.includes("\n"))) {
    return arrayLiteral(values);
  }
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 2);
  return `[\n${values.map((value) => `${childPad}${indentMultiline(value, indent + 2)},`).join("\n")}\n${pad}]`;
}

function indentMultiline(value: string, indent: number): string {
  const padding = " ".repeat(indent);
  return value
    .split("\n")
    .map((line, index) => (index === 0 ? line : `${padding}${line}`))
    .join("\n");
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/[^A-Za-z0-9_$]/g, "");
}

export function buildNames(
  componentNames: string[],
  options: ResolvedOptions,
  diagnostics: ConversionDiagnostic[],
): NameMaps {
  const schemaNames = new Map<string, string>();
  const typeNames = new Map<string, string>();
  const operationNames = new Map<string, string>();
  const order = new Map<string, number>();
  const usedSchemaNames = new Map<string, number>();
  const usedTypeNames = new Map<string, number>();

  for (const [index, componentName] of componentNames.entries()) {
    order.set(componentName, index);
    const schemaBase = sanitizeIdentifier(`${options.schemaNamePrefix}${componentName}${options.schemaNameSuffix}`);
    schemaNames.set(componentName, uniqueName(schemaBase, usedSchemaNames, componentName, diagnostics));

    const typeBase = sanitizeIdentifier(
      options.schemaNameSuffix && componentName.endsWith(options.schemaNameSuffix)
        ? componentName.slice(0, -options.schemaNameSuffix.length)
        : componentName,
    );
    typeNames.set(componentName, uniqueName(typeBase, usedTypeNames, componentName, diagnostics));
  }

  return { enums: new Map(), schemaNames, typeNames, operationNames, order };
}

// Operation export name minus the configured operation suffix (getUserOperation -> getUser).
export function operationBaseName(exportName: string, suffix: string): string {
  return suffix && exportName.endsWith(suffix) ? exportName.slice(0, -suffix.length) : exportName;
}

export function uniqueName(
  base: string,
  used: Map<string, number>,
  componentName: string,
  diagnostics: ConversionDiagnostic[],
): string {
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  if (count === 0) {
    return base;
  }

  diagnostics.push({
    level: "warning",
    code: "name.collision",
    path: `#/components/schemas/${escapePointer(componentName)}`,
    message: `Generated name "${base}" collided; using "${base}_${count + 1}".`,
  });
  return `${base}_${count + 1}`;
}

export function sanitizeIdentifier(value: string): string {
  let result = value.replace(/[^A-Za-z0-9_$]/g, "");
  if (!/^[A-Za-z_$]/.test(result)) {
    result = `Schema${result}`;
  }
  if (reservedWords.has(result)) {
    result = `Schema${result}`;
  }
  return result || "Schema";
}

export function jsonLiteral(value: unknown): string | undefined {
  if (value === null) {
    return "null";
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : undefined;
  }
  if (Array.isArray(value)) {
    const values = value.map(jsonLiteral);
    return values.includes(undefined) ? undefined : `[${values.join(", ")}]`;
  }
  const object = asRecord(value);
  if (object) {
    const entries = Object.keys(object)
      .sort()
      .map((key) => {
        const child = jsonLiteral(object[key]);
        return child === undefined ? undefined : `${JSON.stringify(key)}: ${child}`;
      });
    return entries.includes(undefined) ? undefined : `{ ${entries.join(", ")} }`;
  }
  return undefined;
}

export function stableJson(value: unknown): string | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : undefined;
  }
  if (Array.isArray(value)) {
    const values = value.map(stableJson);
    return values.includes(undefined) ? undefined : `[${values.join(",")}]`;
  }
  const object = asRecord(value);
  if (object) {
    const entries = Object.keys(object)
      .sort()
      .map((key) => {
        const child = stableJson(object[key]);
        return child === undefined ? undefined : `${JSON.stringify(key)}:${child}`;
      });
    return entries.includes(undefined) ? undefined : `{${entries.join(",")}}`;
  }
  return undefined;
}

export function propertyKey(value: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value) && !reservedWords.has(value) ? value : JSON.stringify(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isSchemaObject(value: unknown): value is Record<string, unknown> {
  return !!asRecord(value);
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

export function usedIdentifiers(text: string, candidates: Iterable<string>): string[] {
  const used: string[] = [];
  for (const candidate of candidates) {
    // todo: investigate if a literal `$` in an identifier acts as an end-of-string anchor instead of a literal character, breaking the match.
    if (new RegExp(`\\b${candidate}\\b`).test(text)) {
      used.push(candidate);
    }
  }
  return used.sort();
}

export function escapePointer(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function unescapePointer(value: string): string {
  return value.replace(/~1/g, "/").replace(/~0/g, "~");
}
