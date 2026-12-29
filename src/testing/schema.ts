import type { Ajv2020, ErrorObject, ValidateFunction } from "ajv/dist/2020.js";
import type { SchemaDialect, SchemaMap } from "../core.js";
import { asRecord, unescapePointer } from "../emit.js";
import { visitSchemas } from "../references.js";
import type { SafeParser } from "./types.js";

type ObjectMap = Record<string, unknown>;

export interface SchemaIssue {
  /** JSON pointer into the data; empty for the data itself. */
  path: string;
  message: string;
  /** The schema keyword the data breaks. */
  keyword?: string;
}

const componentPrefix = "#/components/schemas/";
const compositionKeywords = ["$ref", "allOf", "anyOf", "oneOf", "not", "if"];

type AjvModules = Awaited<ReturnType<typeof importAjv>>;

async function importAjv() {
  try {
    const [ajv, formats] = await Promise.all([import("ajv/dist/2020.js"), import("ajv-formats")]);
    return { ajv, formats: formats.default };
  } catch (error) {
    throw new Error(
      "Checking data against JSON Schemas needs Ajv (npm install -D ajv ajv-formats), unless test.operations gives " +
        `the generated schemas: ${(error as Error).message}`,
      { cause: error },
    );
  }
}

export function isSafeParser(schema: unknown): schema is SafeParser {
  return typeof (schema as Partial<SafeParser> | undefined)?.safeParse === "function";
}

export function safeParseIssues(schema: SafeParser, data: unknown): SchemaIssue[] {
  const result = schema.safeParse(data);
  if (result.success) {
    return [];
  }
  return (result.error?.issues ?? []).map(({ message, path }) => ({
    path: (path ?? []).map((key) => `/${String(key)}`).join(""),
    message,
  }));
}

/** Checks data against the schemas of one OpenAPI document as they are written, without generated code. */
export class SchemaValidator {
  private readonly schemas: SchemaMap;
  private readonly dialect: SchemaDialect;
  /** A component's schema ID is its position: names may hold characters that a URI cannot. */
  private readonly ids: Map<string, string>;
  private readonly problems = new Map<string, string>();
  private readonly compiled = new WeakMap<object, ValidateFunction>();
  private modules?: AjvModules;
  private ajv?: Ajv2020;

  constructor(schemas: SchemaMap = {}, dialect: SchemaDialect = "unknown") {
    this.schemas = schemas;
    this.dialect = dialect;
    this.ids = new Map(Object.keys(schemas).map((name, index) => [name, `sdksmith://schemas/${index}`]));
  }

  /** Loads Ajv, which `issues` needs. */
  async load(): Promise<void> {
    this.modules ??= await importAjv();
  }

  /** Throws when the schema itself is invalid. */
  issues(schema: unknown, data: unknown): SchemaIssue[] {
    const validate = this.compile(schema);
    return validate(data) ? [] : (validate.errors ?? []).map(toIssue);
  }

  /** What stands in the way of checking against a schema, looking through its references. */
  inspect(schema: unknown): { problem?: string; hasCelRules: boolean } {
    const seen = new Set<string>();
    const stack = [schema];
    let hasCelRules = false;
    while (stack.length > 0) {
      let problem: string | undefined;
      visitSchemas(schemaDocument(stack.pop()), (item) => {
        hasCelRules ||= Array.isArray(item["x-validations"]);
        if (typeof item.$ref !== "string") {
          return;
        }
        const name = this.componentName(item.$ref);
        if (name === undefined) {
          problem ??= `${item.$ref.startsWith("#") ? "unresolved" : "external or unsupported"} ref '${item.$ref}'`;
        } else if (this.isCyclicAlias(name)) {
          problem ??= `circular ref '${item.$ref}'`;
        } else if (!seen.has(name)) {
          seen.add(name);
          stack.push(this.schemas[name]);
        }
      });
      if (problem) {
        return { problem, hasCelRules };
      }
    }
    return { hasCelRules };
  }

  /** The schema a chain of references ends at. */
  resolve(schema: unknown): ObjectMap | undefined {
    let current = asRecord(schema);
    const seen = new Set<string>();
    while (typeof current?.$ref === "string") {
      const name = this.componentName(current.$ref);
      if (name === undefined || seen.has(name)) {
        return undefined;
      }
      seen.add(name);
      const { $ref: _ref, ...siblings } = current;
      const target = asRecord(this.schemas[name]);
      current = target && (this.dialect === "3.0" ? target : { ...target, ...siblings });
    }
    return current;
  }

  component(name: string): unknown {
    return this.schemas[name];
  }

  private componentName(ref: string): string | undefined {
    const name = ref.startsWith(componentPrefix) ? unescapePointer(ref.slice(componentPrefix.length)) : undefined;
    return name !== undefined && this.ids.has(name) ? name : undefined;
  }

  // `Node: { $ref: Node }` says nothing, and would validate forever.
  private isCyclicAlias(name: string): boolean {
    const seen = new Set<string>();
    let current: string | undefined = name;
    while (current !== undefined) {
      if (seen.has(current)) {
        return true;
      }
      seen.add(current);
      const ref: unknown = asRecord(this.schemas[current])?.$ref;
      current = typeof ref === "string" ? this.componentName(ref) : undefined;
    }
    return false;
  }

  private compile(schema: unknown): ValidateFunction {
    const key = schema !== null && typeof schema === "object" ? schema : undefined;
    const cached = key && this.compiled.get(key);
    if (cached) {
      return cached;
    }
    this.ajv ??= this.createAjv();
    const normalized = this.normalize(schema) as object | boolean;
    let validate: ValidateFunction;
    try {
      validate = this.ajv.compile(normalized);
    } catch (error) {
      const [component] = [...this.problems.values()];
      throw new Error(`Invalid schema: ${component ?? (error as Error).message}`, { cause: error });
    }
    if (key) {
      this.compiled.set(key, validate);
    }
    return validate;
  }

  private createAjv(): Ajv2020 {
    if (!this.modules) {
      throw new Error("The schema validator was used before it was loaded.");
    }
    const { formats } = this.modules;
    const ajv = new this.modules.ajv.Ajv2020({
      allErrors: true,
      strict: false,
      logger: false,
      multipleOfPrecision: 6,
      // Many documents have patterns, such as [\w-.], that are only valid without the u flag.
      code: { regExp: Object.assign(lenientRegExp, { code: "new RegExp" }) },
    });
    formats.default(ajv);
    for (const [name, id] of this.ids) {
      try {
        ajv.addSchema(this.normalize(this.schemas[name]) as object, id);
      } catch (error) {
        this.problems.set(name, `component schema "${name}": ${(error as Error).message}`);
      }
    }
    return ajv;
  }

  /** The schema as JSON Schema 2020-12, with the document's own references pointing at its components. */
  private normalize(schema: unknown): unknown {
    const document = schemaDocument(structuredClone(schema));
    visitSchemas(document, (item) => {
      const name = typeof item.$ref === "string" ? this.componentName(item.$ref) : undefined;
      if (name !== undefined) {
        if (this.dialect === "3.0") {
          removeKeys(item, (key) => key !== "$ref");
        }
        item.$ref = this.ids.get(name);
      }
      if (this.ids.size > 0) {
        // References were resolved when the document was prepared, and two copies of an anchor would clash.
        removeKeys(item, (key) => key === "$id" || key === "$anchor" || key === "$schema");
      }
      normalizeKeywords(item);
    });
    return document.components.schemas.schema;
  }
}

/** Puts a lone schema where the document walkers look for one. */
function schemaDocument(schema: unknown): { components: { schemas: { schema: unknown } } } {
  return { components: { schemas: { schema } } };
}

function lenientRegExp(pattern: string, flags: string): RegExp {
  try {
    return new RegExp(pattern, flags);
  } catch {
    return new RegExp(pattern);
  }
}

function removeKeys(schema: ObjectMap, shouldRemove: (key: string) => boolean): void {
  for (const key of Object.keys(schema).filter(shouldRemove)) {
    delete schema[key];
  }
}

// OpenAPI 3.0 has `nullable` and boolean exclusive bounds; its annotations may hold data that looks like a schema.
function normalizeKeywords(schema: ObjectMap): void {
  const { nullable } = schema;
  removeKeys(
    schema,
    (key) =>
      key.startsWith("x-") || ["nullable", "example", "examples", "default", "xml", "discriminator"].includes(key),
  );
  for (const [exclusive, inclusive] of [
    ["exclusiveMinimum", "minimum"],
    ["exclusiveMaximum", "maximum"],
  ] as const) {
    if (schema[exclusive] === true && typeof schema[inclusive] === "number") {
      schema[exclusive] = schema[inclusive];
      delete schema[inclusive];
    } else if (typeof schema[exclusive] === "boolean") {
      delete schema[exclusive];
    }
  }
  if (nullable !== true) {
    return;
  }
  const { type } = schema;
  if (
    type === undefined ||
    schema.const !== undefined ||
    compositionKeywords.some((key) => schema[key] !== undefined)
  ) {
    const rest = { ...schema };
    removeKeys(schema, () => true);
    schema.anyOf = [rest, { type: "null" }];
    return;
  }
  schema.type = [...new Set([type, "null"].flat())];
  if (Array.isArray(schema.enum) && !schema.enum.includes(null)) {
    schema.enum = [...schema.enum, null];
  }
}

function toIssue({ instancePath, keyword, message = "is invalid", params }: ErrorObject): SchemaIssue {
  const { additionalProperty, allowedValues } = params as { additionalProperty?: string; allowedValues?: unknown[] };
  const detail = additionalProperty ?? allowedValues?.map((value) => JSON.stringify(value)).join(", ");
  return { path: instancePath, keyword, message: detail === undefined ? message : `${message}: ${detail}` };
}
