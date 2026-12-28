import { createRequire } from "node:module";
import type { ConvertContext } from "./core.js";
import { diagnostic } from "./diagnostics.js";
import { asRecord, unescapePointer } from "./emit.js";

const load = createRequire(import.meta.url);
const kubernetesFunctions = new Set([
  "isSorted",
  "sum",
  "min",
  "max",
  "url",
  "isURL",
  "ip",
  "isIP",
  "cidr",
  "isCIDR",
  "isCanonical",
  "quantity",
  "isQuantity",
  "semver",
  "isSemver",
  "find",
  "findAll",
  "isValid",
  "validate",
]);

// Inspect parsed nodes so string literals and fields called oldSelf are ordinary data.
function unsupportedFeature(ast: unknown): string | undefined {
  const stack = [ast];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    const expression = asRecord(node);
    if (!expression) {
      continue;
    }
    const { op, args } = expression;
    if (op === "id" && args === "oldSelf") {
      return "oldSelf";
    }
    if ((op === "call" || op === "rcall") && Array.isArray(args) && kubernetesFunctions.has(args[0])) {
      return args[0];
    }
    if (op !== "value") {
      stack.push(args);
    }
  }
  return undefined;
}

interface Rule {
  rule: string;
  message?: string;
  messageExpression?: string;
  path: (string | number)[];
}

function fieldPath(text: string): (string | number)[] | undefined {
  const parts: (string | number)[] = [];
  const pattern = /(?:^|\.)([\w$-]+)|\[(?:'(.*?)'|"(.*?)"|(\d+))\]/y;
  while (pattern.lastIndex < text.length) {
    const part = pattern.exec(text);
    if (!part) {
      return undefined;
    }
    parts.push(part[4] === undefined ? (part[1] ?? part[2] ?? part[3]!) : Number(part[4]));
  }
  return parts;
}

// Index a graph rather than expanding refs in place. Only numeric typing matters to CEL.
interface NumericNode {
  integer?: boolean;
  fields?: Record<string, number>;
  items?: number;
  prefix?: number[];
  extra?: number;
  branches?: number[];
  patterns?: [string, number][];
  dependencies?: [string, number][];
  conditional?: [predicate: number, yes: number, no: number];
}

function numericTypes(root: Record<string, unknown>, context: ConvertContext, predicates: unknown[]): NumericNode[] {
  const indices = new Map<object, number>();
  const queue: Record<string, unknown>[] = [];
  const nodes: NumericNode[] = [];
  function index(raw: unknown): number {
    const schema = asRecord(raw);
    if (!schema) {
      return -1;
    }
    const known = indices.get(schema);
    if (known !== undefined) {
      return known;
    }
    const next = queue.length;
    indices.set(schema, next);
    queue.push(schema);
    return next;
  }
  index(root);
  for (const schema of queue) {
    const node: NumericNode = {};
    nodes.push(node);
    if (
      schema.type === "integer" ||
      (Array.isArray(schema.type) && schema.type.includes("integer") && !schema.type.includes("number"))
    ) {
      node.integer = true;
    }
    if (schema.properties) {
      node.fields = Object.fromEntries(
        Object.entries(asRecord(schema.properties) ?? {}).map(([key, child]) => [key, index(child)]),
      );
    }
    const patterns = asRecord(schema.patternProperties);
    if (patterns) {
      node.patterns = Object.entries(patterns).map(([pattern, child]) => [pattern, index(child)]);
    }
    const dependencies = asRecord(schema.dependentSchemas);
    if (dependencies) {
      node.dependencies = Object.entries(dependencies).map(([key, child]) => [key, index(child)]);
    }
    if (schema.if !== undefined && (schema.then !== undefined || schema.else !== undefined)) {
      node.conditional = [predicates.length, index(schema.then), index(schema.else)];
      predicates.push(schema.if);
    }
    if (Array.isArray(schema.prefixItems)) {
      node.prefix = schema.prefixItems.map(index);
    }
    if (schema.items !== undefined) {
      node.items = index(schema.items);
    }
    if (schema.additionalProperties !== undefined) {
      node.extra = index(schema.additionalProperties);
    }
    const branches: number[] = [];
    const prefix = "#/components/schemas/";
    if (typeof schema.$ref === "string" && schema.$ref.startsWith(prefix)) {
      branches.push(index(context.schemas[unescapePointer(schema.$ref.slice(prefix.length))]));
    }
    for (const key of ["allOf", "oneOf", "anyOf"]) {
      const list = schema[key];
      if (Array.isArray(list)) {
        branches.push(...list.map(index));
      }
    }
    if (branches.length) {
      node.branches = branches;
    }
  }
  return nodes.some((node) => node.integer) ? nodes : [];
}

export function applyCel(
  expression: string,
  schema: Record<string, unknown> | undefined,
  context: ConvertContext,
  predicateExpression: (schema: unknown) => string,
): string {
  const input = schema?.["x-validations"];
  if (!schema || input === undefined) {
    return expression;
  }
  const base = `${context.path}/x-validations`;
  const error = (message: string, path = base) =>
    context.diagnostics.push(diagnostic("invalid.validation", message, path, context.options));
  if (!Array.isArray(input)) {
    error("x-validations must be an array of CEL rules.");
    return expression;
  }
  if (!input.length) {
    return expression;
  }
  let cel: typeof import("@marcbachmann/cel-js");
  try {
    cel = load("@marcbachmann/cel-js");
  } catch (cause) {
    error(`Install @marcbachmann/cel-js@8 to generate CEL validators. ${(cause as Error).message}`);
    return expression;
  }
  const rules: Rule[] = [];
  for (const [i, item] of input.entries()) {
    const path = `${base}/${i}`;
    const entry = asRecord(item);
    if (
      !entry ||
      typeof entry.rule !== "string" ||
      ["message", "messageExpression", "fieldPath"].some(
        (key) => entry[key] !== undefined && typeof entry[key] !== "string",
      )
    ) {
      error(
        "Each validation requires a string rule. Optional message, messageExpression and fieldPath must be strings.",
        path,
      );
      continue;
    }
    const location = fieldPath(String(entry.fieldPath ?? ""));
    if (!location) {
      error("Invalid fieldPath.", `${path}/fieldPath`);
      continue;
    }
    let skip = false;
    for (const key of ["rule", "messageExpression"]) {
      const source = entry[key];
      if (typeof source !== "string") {
        continue;
      }
      let parsed;
      try {
        parsed = cel.parse(source);
      } catch (cause) {
        error(`Invalid CEL ${key}. ${(cause as Error).message}`, `${path}/${key}`);
        skip = true;
        continue;
      }
      const feature = unsupportedFeature(parsed.ast);
      if (feature) {
        context.diagnostics.push(
          diagnostic(
            "unsupported.validation",
            `Skipping validation that requires ${feature}.`,
            `${path}/${key}`,
            context.options,
          ),
        );
        skip = true;
      }
    }
    if (!skip) {
      rules.push({
        rule: entry.rule,
        message: entry.message as string | undefined,
        messageExpression: entry.messageExpression as string | undefined,
        path: location,
      });
    }
  }
  if (!rules.length) {
    return expression;
  }
  context.helpers.add("cel");
  const predicates: unknown[] = [];
  const types = numericTypes(schema, context, predicates);
  // Reuse the same Zod condition as if/then/else. Only the selected branch determines integer fields.
  const checks = types.length ? predicates.map((predicate) => `() => ${predicateExpression(predicate)}`) : [];
  return `${expression}.superRefine(__sdksmithCel(${JSON.stringify(rules)}, ${JSON.stringify(types)}, [${checks.join(", ")}]))`;
}
