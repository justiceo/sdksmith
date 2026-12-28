import { asRecord, unescapePointer } from "./emit.js";

const maxRefDepth = 20;

/**
 * How path parameters, query and JSON body merge into one flat input. Body fields keep their names; a parameter
 * whose name another location (or a nested "body") uses gets its location's prefix, as MCP tool arguments do.
 */
export interface InputPlan {
  params: string[];
  query: string[];
  rename: { params: Record<string, string>; query: Record<string, string> };
  /** "spread": an object body's fields join the input; "nested": any other body is `input.body`. */
  body: "none" | "spread" | "nested";
  bodyOptional: boolean;
}

export function inputPlan(
  params: string[],
  query: string[],
  requestBody: unknown,
  components: Record<string, unknown>,
  mediaTypes: string[],
): InputPlan {
  const body = resolveBody(requestBody, components, mediaTypes);
  const bodyNames = body.kind === "spread" ? body.names : body.kind === "nested" ? new Set(["body"]) : new Set();
  const rename = {
    params: prefixCollisions(params, "path_", (name) => query.includes(name) || bodyNames.has(name)),
    query: prefixCollisions(query, "query_", (name) => params.includes(name) || bodyNames.has(name)),
  };
  return { params, query, rename, body: body.kind, bodyOptional: body.optional };
}

function prefixCollisions(
  names: string[],
  prefix: string,
  collides: (name: string) => boolean,
): Record<string, string> {
  return Object.fromEntries(names.filter(collides).map((name) => [name, `${prefix}${name}`]));
}

function hasRenames(plan: InputPlan): boolean {
  return Object.keys(plan.rename.params).length > 0 || Object.keys(plan.rename.query).length > 0;
}

/** The plan as the runtime needs it, or undefined when it is the default (no renames, object or no body). */
export function inputPlanLiteral(plan: InputPlan): Record<string, unknown> | undefined {
  if (!hasRenames(plan) && plan.body !== "nested") {
    return undefined;
  }
  const literal: Record<string, unknown> = {};
  if (Object.keys(plan.rename.params).length > 0) {
    literal.params = plan.rename.params;
  }
  if (Object.keys(plan.rename.query).length > 0) {
    literal.query = plan.rename.query;
  }
  if (plan.body === "nested") {
    literal.body = "nested";
  }
  return literal;
}

/** A TypeScript type for the flat, parsed input of `operationRef`. */
export function inputTypeExpression(plan: InputPlan, operationRef: string): string {
  const parts: string[] = [];
  const pushParameterPart = (location: "params" | "query"): void => {
    const names = location === "params" ? plan.params : plan.query;
    if (names.length === 0) {
      return;
    }
    const source = `z.output<typeof ${operationRef}.request.${location}>`;
    const rename = plan.rename[location];
    const renamed = Object.entries(rename);
    if (renamed.length === 0) {
      parts.push(source);
      return;
    }
    const keyType = renamed.reduceRight(
      (rest, [from, to]) => `K extends ${JSON.stringify(from)} ? ${JSON.stringify(to)} : ${rest}`,
      "K",
    );
    parts.push(`{ [K in keyof ${source} as ${keyType}]: ${source}[K] }`);
  };
  pushParameterPart("params");
  pushParameterPart("query");
  if (plan.body !== "none") {
    const body = `NonNullable<z.output<typeof ${operationRef}.request.body>>`;
    if (plan.body === "spread") {
      parts.push(plan.bodyOptional ? `Partial<${body}>` : body);
    } else {
      parts.push(plan.bodyOptional ? `{ body?: ${body} }` : `{ body: ${body} }`);
    }
  }
  return parts.length > 0 ? parts.join(" & ") : "Record<string, never>";
}

interface ResolvedBody {
  kind: InputPlan["body"];
  optional: boolean;
  names: Set<string>;
}

function resolveBody(requestBody: unknown, components: Record<string, unknown>, mediaTypes: string[]): ResolvedBody {
  const noBody: ResolvedBody = { kind: "none", optional: false, names: new Set() };
  const object = resolveComponentRef(requestBody, components, "requestBodies");
  if (!object) {
    return noBody;
  }
  const content = asRecord(object.content) ?? {};
  const selected = mediaTypes.filter((mediaType) => content[mediaType] !== undefined);
  if (selected.length === 0) {
    return noBody;
  }
  const optional = object.required !== true;
  // With several media types the body schema is a map keyed by media type, so it stays nested.
  if (selected.length > 1) {
    return { kind: "nested", optional, names: new Set() };
  }
  const names = objectPropertyNames(asRecord(content[selected[0]!])?.schema, components, 0);
  return names ? { kind: "spread", optional, names } : { kind: "nested", optional, names: new Set() };
}

// Property names of an object-like schema, or undefined when the schema may be something other than an object.
export function objectPropertyNames(
  schema: unknown,
  components: Record<string, unknown>,
  depth: number,
): Set<string> | undefined {
  const raw = asRecord(schema);
  if (raw && typeof raw.$ref === "string" && raw.properties !== undefined && depth <= maxRefDepth) {
    const { $ref, ...siblings } = raw;
    const targetNames = objectPropertyNames({ $ref }, components, depth + 1);
    const siblingNames = objectPropertyNames({ ...siblings, type: "object" }, components, depth + 1);
    return targetNames && siblingNames ? new Set([...targetNames, ...siblingNames]) : undefined;
  }
  const object = resolveComponentRef(schema, components, "schemas");
  if (!object || depth > maxRefDepth || object.nullable === true) {
    return undefined;
  }
  const isObjectTypeArray = Array.isArray(object.type) && object.type.length === 1 && object.type[0] === "object";
  if (Array.isArray(object.type) && !isObjectTypeArray) {
    return undefined;
  }
  const names = new Set(Object.keys(asRecord(object.properties) ?? {}));
  for (const keyword of ["allOf", "oneOf", "anyOf"] as const) {
    const branches = object[keyword];
    if (!Array.isArray(branches)) {
      continue;
    }
    for (const branch of branches) {
      const branchNames = objectPropertyNames(branch, components, depth + 1);
      if (!branchNames) {
        return undefined;
      }
      for (const name of branchNames) {
        names.add(name);
      }
    }
    return names;
  }
  const isObject =
    object.type === "object" ||
    isObjectTypeArray ||
    (object.type === undefined && (object.properties !== undefined || object.additionalProperties !== undefined));
  return isObject ? names : undefined;
}

function resolveComponentRef(
  value: unknown,
  components: Record<string, unknown>,
  kind: "schemas" | "requestBodies",
): Record<string, unknown> | undefined {
  let object = asRecord(value);
  const prefix = `#/components/${kind}/`;
  for (let hops = 0; object && typeof object.$ref === "string" && hops < maxRefDepth; hops += 1) {
    if (!object.$ref.startsWith(prefix)) {
      return undefined;
    }
    object = asRecord(asRecord(components[kind])?.[unescapePointer(object.$ref.slice(prefix.length))]);
  }
  return object;
}
