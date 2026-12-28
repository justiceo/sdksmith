import { applyCel } from "./cel.js";
import { type ConvertContext, MAX_SCHEMA_DEPTH, type SchemaMap } from "./core.js";
import { diagnostic } from "./diagnostics.js";
import {
  asRecord,
  describeExpression,
  escapePointer,
  isFiniteNumber,
  isSchemaObject,
  jsonLiteral,
  literalObjectExpression,
  propertyKey,
  stableJson,
  unescapePointer,
} from "./emit.js";

const schemaRefPrefix = "#/components/schemas/";

export function convertSchema(schema: unknown, context: ConvertContext): string {
  if (context.depth.current >= MAX_SCHEMA_DEPTH) {
    addDiagnostic(
      context,
      "invalid.schema",
      `Schema nesting exceeds the maximum supported depth (${MAX_SCHEMA_DEPTH}); likely a circular or pathological schema.`,
      context.path,
    );
    return "z.unknown()";
  }
  context.depth.current += 1;
  try {
    const object = asRecord(schema);
    const extension = object ? context.names.enums?.get(object) : undefined;
    return describeExpression(
      applyCel(convertSchemaInner(schema, context), object, context, (predicate) =>
        convertSchema(predicate, { ...predicateContext(context), path: `${context.path}/if`, inProperty: false }),
      ),
      extension?.description ?? object?.description,
      context.options,
    );
  } finally {
    context.depth.current -= 1;
  }
}

// Intersecting raw keys with the parent's transformed values can make Zod throw.
function checksDeclaredKeys(branches: unknown[], properties: Record<string, unknown> | undefined): boolean {
  return (
    !!properties &&
    branches.length > 0 &&
    branches.every((branch) => {
      const member = asRecord(branch);
      return (
        member &&
        Array.isArray(member.required) &&
        member.required.every((key) => typeof key === "string" && Object.hasOwn(properties, key)) &&
        Object.keys(member).every((key) => key === "required" || (key === "type" && member.type === "object"))
      );
    })
  );
}

function convertSchemaInner(schema: unknown, context: ConvertContext): string {
  if (typeof schema === "boolean" && context.dialect === "3.1") {
    return schema ? "z.unknown()" : "z.never()";
  }
  const object = asRecord(schema);
  if (!object) {
    addInvalidSchema(context, "Schema must be an object.");
    return "z.unknown()";
  }

  const ref = object.$ref;
  if (typeof ref === "string") {
    return convertRef(ref, object, context);
  }

  if (object.discriminator !== undefined && !Array.isArray(object.oneOf) && !Array.isArray(object.anyOf)) {
    addDiagnostic(
      context,
      "unsupported.discriminator",
      "A discriminator needs explicit oneOf or anyOf branches.",
      `${context.path}/discriminator`,
    );
  }

  if (context.dialect === "3.1" && object.nullable === true) {
    addDiagnostic(
      context,
      "unsupported.keyword",
      "nullable is an OpenAPI 3.0 keyword; use a type array including null in OpenAPI 3.1.",
      `${context.path}/nullable`,
    );
  }

  const parts: string[] = [];
  const assertions: string[] = [];
  for (const keyword of ["oneOf", "anyOf", "allOf"] as const) {
    const branches = object[keyword];
    if (!Array.isArray(branches)) {
      continue;
    }
    const checksOnly = checksDeclaredKeys(branches, asRecord(object.properties));
    const branchContext = checksOnly ? predicateContext(context) : context;
    const part =
      keyword === "allOf"
        ? convertAllOf(branches, branchContext)
        : convertUnion(branches, branchContext, keyword, object.discriminator);
    if (checksOnly) {
      assertions.push(part);
    } else {
      parts.push(part);
    }
  }
  const composed = parts.length > 0 || assertions.length > 0;
  if (Object.hasOwn(object, "const")) {
    parts.push(literalExpression(object.const, context, "unsafe.literal") ?? "z.unknown()");
  } else if (Array.isArray(object.enum)) {
    const name = context.names.enums?.get(object)?.name;
    parts.push(name ? `z.enum(${name})` : convertEnum(object.enum, context));
  }

  const conditional = object.not !== undefined || object.if !== undefined;
  if (
    composed &&
    object.type === "object" &&
    !object.properties &&
    !object.required &&
    object.additionalProperties === undefined
  ) {
    // The branches supply the shape. Checking the raw record separately preserves their transforms.
    assertions.push(applyObjectConstraints("z.record(z.string(), z.unknown())", object, context));
  } else if (
    (composed || !parts.length) &&
    (object.type !== undefined ||
      object.properties !== undefined ||
      object.required !== undefined ||
      object.additionalProperties !== undefined ||
      (!parts.length && !conditional))
  ) {
    const { types, nullable } = normalizeType(object, context);
    const requiredOnly =
      object.type === undefined &&
      Array.isArray(object.required) &&
      object.properties === undefined &&
      object.additionalProperties === undefined;
    const typed = types.map((type) =>
      convertTypedSchema(object, type, requiredOnly ? predicateContext(context) : context),
    );
    if (requiredOnly) {
      // An untyped required constraint applies to objects only.
      typed.push("z.null()", "z.boolean()", "z.number()", "z.string()", "z.array(z.unknown())");
    }
    let expression = typed.length === 1 ? typed[0]! : `z.union([${typed.join(", ")}])`;
    if (nullable && (!composed || Array.isArray(object.type))) {
      expression += ".nullable()";
    }
    parts.push(expression);
  }
  let expression = parts.length ? parts.reduce(intersection) : "z.unknown()";
  for (const assertion of assertions) {
    expression = `z.unknown().refine((value) => ${assertion}.safeParse(value).success, "Value failed a composition constraint.").pipe(${expression})`;
  }
  if (object.type === undefined) {
    // A constraint without a type applies only to values of its own kind.
    expression = applyUntypedChecks(expression, object, context);
  }
  if (composed || (Array.isArray(object.enum) && !object.enum.includes(null)) || Object.hasOwn(object, "const")) {
    expression = applyNullable(expression, object);
  }
  if (object.not !== undefined) {
    const forbidden = convertSchema(object.not, {
      ...predicateContext(context),
      path: `${context.path}/not`,
      inProperty: false,
    });
    expression = `z.unknown().refine((value) => !${forbidden}.safeParse(value).success, "Value matches a forbidden schema.").pipe(${expression})`;
  }
  expression = applyConditional(expression, object, context);
  // The default must wrap the entire pipeline so Zod fills omitted object fields.
  return applyDefault(applyUnevaluated(expression, object, context), object, context);
}

// unevaluatedProperties sees successful evaluations across allOf and refs. Check before object parsers strip keys.
function applyUnevaluated(
  expression: string,
  schema: Record<string, unknown> | undefined,
  context: ConvertContext,
): string {
  if (!schema) {
    return expression;
  }
  for (const keyword of ["unevaluatedItems", "unevaluatedProperties"] as const) {
    if (schema[keyword] === undefined) {
      continue;
    }
    if (keyword === "unevaluatedProperties" && schema[keyword] === false) {
      const keys = staticProperties(schema, context);
      if (keys) {
        return `z.unknown().refine((value) => !value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).every((key) => (${JSON.stringify([...keys].sort())} as string[]).includes(key)), "Unexpected unevaluated property.").pipe(${expression})`;
      }
    }
    addDiagnostic(
      context,
      "unsupported.keyword",
      `${keyword} requires JSON Schema evaluation state and is not supported.`,
      `${context.path}/${keyword}`,
    );
  }
  return expression;
}

function staticProperties(schema: Record<string, unknown>, context: ConvertContext): Set<string> | undefined {
  const keys = new Set<string>();
  const seen = new Set<object>();
  const stack: unknown[] = [schema];
  while (stack.length) {
    const value = stack.pop();
    if (typeof value === "boolean") {
      continue;
    }
    const object = asRecord(value);
    if (!object) {
      return undefined;
    }
    if (seen.has(object)) {
      continue;
    }
    seen.add(object);
    if (
      ["patternProperties", "dependentSchemas", "oneOf", "anyOf", "if", "$dynamicRef"].some(
        (key) => object[key] !== undefined,
      ) ||
      (object.additionalProperties !== undefined && object.additionalProperties !== false)
    ) {
      return undefined;
    }
    if (typeof object.$ref === "string") {
      stack.push(refTargetSchema(object.$ref, context));
    }
    if (Array.isArray(object.allOf)) {
      stack.push(...object.allOf);
    }
    for (const key of Object.keys(asRecord(object.properties) ?? {})) {
      keys.add(key);
    }
  }
  return keys;
}

function intersection(left: string, right: string): string {
  return `z.intersection(${left}, ${right})`;
}

function applyUntypedChecks(expression: string, schema: Record<string, unknown>, context: ConvertContext): string {
  const groups = [
    ["string", ["minLength", "maxLength", "pattern", "format"], 'typeof value !== "string"'],
    [
      "number",
      ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
      'typeof value !== "number"',
    ],
    ["array", ["items", "prefixItems", "minItems", "maxItems", "uniqueItems", "contains"], "!Array.isArray(value)"],
    [
      "object",
      ["minProperties", "maxProperties", "dependentRequired", "dependentSchemas", "patternProperties", "propertyNames"],
      '!value || typeof value !== "object" || Array.isArray(value)',
    ],
  ] as const;
  for (const [type, keys, guard] of groups) {
    if (!keys.some((key) => schema[key] !== undefined)) {
      continue;
    }
    if (
      type === "object" &&
      (schema.properties !== undefined || schema.required !== undefined || schema.additionalProperties !== undefined)
    ) {
      continue;
    }
    const check = convertTypedSchema(
      { items: context.dialect === "3.1" ? true : {}, additionalProperties: true, ...schema },
      type,
      context,
    );
    expression = `z.unknown().refine((value) => ${guard} || ${check}.safeParse(value).success).pipe(${expression})`;
  }
  return expression;
}

function normalizeType(
  schema: Record<string, unknown>,
  context: ConvertContext,
): { types: string[]; nullable: boolean } {
  const rawType = schema.type;
  if (Array.isArray(rawType)) {
    if (context.dialect === "3.0") {
      addDiagnostic(context, "invalid.schema", "OpenAPI 3.0 schemas cannot use type arrays.", `${context.path}/type`);
    }
    const nullable = rawType.includes("null");
    const types = rawType.filter((item): item is string => typeof item === "string" && item !== "null");
    return { types: types.length > 0 ? types : ["null"], nullable };
  }

  if (typeof rawType === "string") {
    return { types: [rawType], nullable: schema.nullable === true };
  }

  if (schema.nullable === true) {
    addDiagnostic(context, "ambiguous.type", "nullable requires an explicit type.", `${context.path}/nullable`);
  }

  if (schema.properties !== undefined) {
    addDiagnostic(
      context,
      "ambiguous.type",
      "Schema has properties but no explicit type; treating it as an object.",
      context.path,
    );
    return { types: ["object"], nullable: false };
  }

  if (schema.additionalProperties !== undefined || Array.isArray(schema.required)) {
    return { types: ["object"], nullable: false };
  }

  addDiagnostic(context, "ambiguous.type", "Schema has no explicit type.", context.path);
  return { types: ["unknown"], nullable: false };
}

function convertTypedSchema(schema: Record<string, unknown>, type: string, context: ConvertContext): string {
  switch (type) {
    case "string":
      return convertString(schema, context);
    case "number":
      return convertNumber(numberBase(schema), schema, context);
    case "integer":
      return convertNumber(integerBase(schema), schema, context);
    case "boolean":
      return "z.boolean()";
    case "null":
      return "z.null()";
    case "array":
      return convertArray(schema, context);
    case "object":
      return convertObject(schema, context);
    case "unknown":
      return "z.unknown()";
    default:
      addInvalidSchema(context, `Unsupported schema type "${type}".`);
      return "z.unknown()";
  }
}

// `x-error-message`: a string applies to the "required" checks (minLength, minItems, format);
// an object maps constraint keywords to their messages.
function errorMessageFor(schema: Record<string, unknown>, keyword: string): string | undefined {
  const raw = schema["x-error-message"];
  if (typeof raw === "string") {
    return keyword === "minLength" || keyword === "minItems" || keyword === "format" ? raw : undefined;
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const value = (raw as Record<string, unknown>)[keyword];
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

// Best-effort regexes for formats zod lacks; the exact grammars (RFC 3986/6570, IDNA) need a parser.
const IDN_HOSTNAME_REGEX =
  "/^[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?(?:\\.[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?)*$/u";
const IDN_EMAIL_REGEX = "/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/u";
const URI_REFERENCE_REGEX =
  "/^[A-Za-z][A-Za-z0-9+.-]*:\\/\\/[^\\s]*$|^[^\\s:]*$|^\\/[^\\s]*$|^[^\\s]*\\?[^\\s]*$|^[^\\s]*#[^\\s]*$/";
const IRI_REGEX = "/^[A-Za-z][A-Za-z0-9+.-]*:\\S*$/u";
const IRI_REFERENCE_REGEX = "/^\\S*$/u";
const URI_TEMPLATE_REGEX = "/^(?:[^{}]|\\{[^{}]*\\})*$/";
const JSON_POINTER_REGEX = "/^(?:\\/(?:[^~/]|~0|~1)*)*$/";
const RELATIVE_JSON_POINTER_REGEX = "/^(?:0|[1-9][0-9]*)(?:#|(?:\\/(?:[^~/]|~0|~1)*)*)$/";

function convertString(schema: Record<string, unknown>, context: ConvertContext): string {
  let expression = "z.string()";
  const customFormat = typeof schema.format === "string" ? context.options.customFormats[schema.format] : undefined;

  if (typeof schema.format === "string" && !customFormat) {
    switch (schema.format) {
      case "email": {
        const message = errorMessageFor(schema, "format");
        const trim = schema["x-trim"] === true ? ".trim()" : "";
        expression =
          trim || message ? `z.string()${trim}.email(${message ? JSON.stringify(message) : ""})` : "z.email()";
        break;
      }
      case "uuid":
        expression = "z.uuid()";
        break;
      case "uri":
      case "url":
        expression = "z.url()";
        break;
      case "date-time":
        expression = "z.iso.datetime()";
        break;
      case "date":
        expression = "z.iso.date()";
        break;
      case "time":
        expression = "z.iso.time()";
        break;
      case "duration":
        expression = "z.iso.duration()";
        break;
      case "hostname":
        expression = "z.hostname()";
        break;
      case "ipv4":
        expression = "z.ipv4()";
        break;
      case "ipv6":
        expression = "z.ipv6()";
        break;
      case "byte":
        expression = "z.base64()";
        break;
      case "password":
      case "binary":
        expression = "z.string()";
        break;
      case "idn-hostname":
        expression = `z.stringFormat("idn-hostname", ${IDN_HOSTNAME_REGEX})`;
        break;
      case "idn-email":
        expression = `z.stringFormat("idn-email", ${IDN_EMAIL_REGEX})`;
        break;
      case "uri-reference":
        expression = `z.stringFormat("uri-reference", ${URI_REFERENCE_REGEX})`;
        break;
      case "iri":
        expression = `z.stringFormat("iri", ${IRI_REGEX})`;
        break;
      case "iri-reference":
        expression = `z.stringFormat("iri-reference", ${IRI_REFERENCE_REGEX})`;
        break;
      case "uri-template":
        expression = `z.stringFormat("uri-template", ${URI_TEMPLATE_REGEX})`;
        break;
      case "json-pointer":
        expression = `z.stringFormat("json-pointer", ${JSON_POINTER_REGEX})`;
        break;
      case "relative-json-pointer":
        expression = `z.stringFormat("relative-json-pointer", ${RELATIVE_JSON_POINTER_REGEX})`;
        break;
      case "regex":
        expression =
          'z.string().refine((value) => { try { new RegExp(value); return true; } catch { return false; } }, "Invalid regular expression")';
        break;
      default:
        addDiagnostic(
          context,
          "unsupported.format",
          `Unsupported string format "${schema.format}".`,
          `${context.path}/format`,
        );
    }
  }

  if ((schema.format === undefined || customFormat) && schema["x-trim"] === true) {
    expression += ".trim()";
  }

  if (isFiniteNumber(schema.minLength)) {
    const message = errorMessageFor(schema, "minLength");
    expression += message ? `.min(${schema.minLength}, ${JSON.stringify(message)})` : `.min(${schema.minLength})`;
  }
  if (isFiniteNumber(schema.maxLength)) {
    const message = errorMessageFor(schema, "maxLength");
    expression += message ? `.max(${schema.maxLength}, ${JSON.stringify(message)})` : `.max(${schema.maxLength})`;
  }
  if (typeof schema.pattern === "string") {
    const regexp = regexpExpression(schema.pattern, context, `${context.path}/pattern`);
    if (regexp) {
      const message = errorMessageFor(schema, "pattern");
      expression += message ? `.regex(${regexp}, ${JSON.stringify(message)})` : `.regex(${regexp})`;
    }
  }

  if (customFormat) {
    context.customFormatsUsed.add(schema.format as string);
    const optionsArg = formatOptionsArgument(schema, context);
    expression += `.transform((value, ctx) => ${customFormat.import}(value, ctx${optionsArg}))`;
  }

  return expression;
}

function formatOptionsArgument(schema: Record<string, unknown>, context: ConvertContext): string {
  if (schema["x-format-options"] === undefined) {
    return "";
  }
  const object = asRecord(schema["x-format-options"]);
  if (!object) {
    addDiagnostic(
      context,
      "invalid.schema",
      "x-format-options must be a plain object.",
      `${context.path}/x-format-options`,
    );
    return "";
  }
  const literal = jsonLiteral(object);
  if (literal === undefined) {
    addDiagnostic(
      context,
      "invalid.schema",
      "x-format-options cannot be emitted safely.",
      `${context.path}/x-format-options`,
    );
    return "";
  }
  return `, ${literal}`;
}

// int64 stays z.int(): z.int64() expects a bigint, and JSON only carries numbers.
function integerBase(schema: Record<string, unknown>): string {
  return schema.format === "int32" ? "z.int32()" : "z.int()";
}

function numberBase(schema: Record<string, unknown>): string {
  if (schema.format === "float") {
    return "z.float32()";
  }
  if (schema.format === "double") {
    return "z.float64()";
  }
  return "z.number()";
}

function convertNumber(base: string, schema: Record<string, unknown>, context: ConvertContext): string {
  let expression = base;

  if (context.dialect === "3.0" && isFiniteNumber(schema.exclusiveMinimum)) {
    addDiagnostic(
      context,
      "invalid.numericConstraint",
      "OpenAPI 3.0 exclusiveMinimum must be boolean.",
      `${context.path}/exclusiveMinimum`,
    );
  }
  if (context.dialect === "3.0" && isFiniteNumber(schema.exclusiveMaximum)) {
    addDiagnostic(
      context,
      "invalid.numericConstraint",
      "OpenAPI 3.0 exclusiveMaximum must be boolean.",
      `${context.path}/exclusiveMaximum`,
    );
  }
  if (context.dialect === "3.1" && typeof schema.exclusiveMinimum === "boolean") {
    addDiagnostic(
      context,
      "invalid.numericConstraint",
      "OpenAPI 3.1 exclusiveMinimum must be numeric.",
      `${context.path}/exclusiveMinimum`,
    );
  }
  if (context.dialect === "3.1" && typeof schema.exclusiveMaximum === "boolean") {
    addDiagnostic(
      context,
      "invalid.numericConstraint",
      "OpenAPI 3.1 exclusiveMaximum must be numeric.",
      `${context.path}/exclusiveMaximum`,
    );
  }

  if (isFiniteNumber(schema.exclusiveMinimum)) {
    expression += `.gt(${schema.exclusiveMinimum})`;
  } else if (schema.exclusiveMinimum === true && isFiniteNumber(schema.minimum)) {
    expression += `.gt(${schema.minimum})`;
  } else if (isFiniteNumber(schema.minimum)) {
    expression += `.gte(${schema.minimum})`;
  }

  if (isFiniteNumber(schema.exclusiveMaximum)) {
    expression += `.lt(${schema.exclusiveMaximum})`;
  } else if (schema.exclusiveMaximum === true && isFiniteNumber(schema.maximum)) {
    expression += `.lt(${schema.maximum})`;
  } else if (isFiniteNumber(schema.maximum)) {
    expression += `.lte(${schema.maximum})`;
  }

  if (
    schema.exclusiveMinimum !== undefined &&
    schema.exclusiveMinimum !== true &&
    !isFiniteNumber(schema.exclusiveMinimum)
  ) {
    addDiagnostic(
      context,
      "invalid.numericConstraint",
      "exclusiveMinimum must be numeric or true.",
      `${context.path}/exclusiveMinimum`,
    );
  }
  if (
    schema.exclusiveMaximum !== undefined &&
    schema.exclusiveMaximum !== true &&
    !isFiniteNumber(schema.exclusiveMaximum)
  ) {
    addDiagnostic(
      context,
      "invalid.numericConstraint",
      "exclusiveMaximum must be numeric or true.",
      `${context.path}/exclusiveMaximum`,
    );
  }
  if (isFiniteNumber(schema.multipleOf)) {
    expression += `.multipleOf(${schema.multipleOf})`;
  }
  return expression;
}

function convertArray(schema: Record<string, unknown>, context: ConvertContext): string {
  if (Array.isArray(schema.prefixItems)) {
    const requiredCount = isFiniteNumber(schema.minItems) ? schema.minItems : 0;
    const tupleItems = schema.prefixItems.map((item, index) => {
      const member = convertSchema(item, {
        ...context,
        path: `${context.path}/prefixItems/${index}`,
        inProperty: false,
      });
      return index < requiredCount ? member : `${member}.optional()`;
    });
    const rest =
      schema.items === false
        ? undefined
        : convertSchema(schema.items ?? true, { ...context, path: `${context.path}/items`, inProperty: false });
    let expression =
      rest === undefined ? `z.tuple([${tupleItems.join(", ")}])` : `z.tuple([${tupleItems.join(", ")}], ${rest})`;
    expression = applyArrayConstraints(expression, schema, context);
    return expression;
  }

  let itemExpression = "z.unknown()";
  if (schema.items === undefined) {
    addDiagnostic(context, "ambiguous.arrayItems", "Array items are missing; using unknown.", `${context.path}/items`);
  } else {
    itemExpression = convertSchema(schema.items, { ...context, path: `${context.path}/items`, inProperty: false });
  }

  let expression = `z.array(${itemExpression})`;
  expression = applyArrayConstraints(expression, schema, context);
  return expression;
}

function applyArrayConstraints(expression: string, schema: Record<string, unknown>, context: ConvertContext): string {
  if (isFiniteNumber(schema.minItems)) {
    const message = errorMessageFor(schema, "minItems");
    const argument = `${schema.minItems}${message ? `, ${JSON.stringify(message)}` : ""}`;
    expression += Array.isArray(schema.prefixItems) ? `.check(z.minLength(${argument}))` : `.min(${argument})`;
  }
  if (isFiniteNumber(schema.maxItems)) {
    const message = errorMessageFor(schema, "maxItems");
    const argument = `${schema.maxItems}${message ? `, ${JSON.stringify(message)}` : ""}`;
    expression += Array.isArray(schema.prefixItems) ? `.check(z.maxLength(${argument}))` : `.max(${argument})`;
  }
  if (schema.uniqueItems === true) {
    context.helpers.add("uniqueItems");
    expression += ".superRefine((items, ctx) => __sdksmithUniqueItems(items, ctx))";
  }
  if (schema.contains !== undefined) {
    context.helpers.add("contains");
    const containsSchema = convertSchema(schema.contains, {
      ...context,
      path: `${context.path}/contains`,
      inProperty: false,
    });
    const min = isFiniteNumber(schema.minContains) ? schema.minContains : 1;
    const max = isFiniteNumber(schema.maxContains) ? schema.maxContains : undefined;
    expression += `.superRefine((items, ctx) => __sdksmithContains(items, ctx, ${containsSchema}, ${min}, ${max === undefined ? "undefined" : max}))`;
  }
  return expression;
}

/** Whether the converted schema fills in a default. One that is not emitted, as it does not fit, does not count. */
export function schemaHasDefault(schema: unknown, context: ConvertContext): boolean {
  const object = asRecord(schema);
  if (!object) {
    return false;
  }
  const isRef = typeof object.$ref === "string" && object.$ref.startsWith(schemaRefPrefix);
  const target = isRef
    ? asRecord(context.schemas[unescapePointer(String(object.$ref).slice(schemaRefPrefix.length))])
    : undefined;
  // OpenAPI 3.0 ignores a default beside $ref, so only 3.1 counts it.
  const own = object.default !== undefined && (typeof object.$ref !== "string" || context.dialect === "3.1");
  const holder = own ? { ...target, ...object } : target;
  return (
    holder?.default !== undefined &&
    jsonLiteral(holder.default) !== undefined &&
    isDefaultCompatible(holder, holder.default)
  );
}

function convertObject(schema: Record<string, unknown>, context: ConvertContext): string {
  const properties = asRecord(schema.properties);
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : [],
  );
  // A required property need not have a declaration. Give it the schema for extra keys.
  const missing = Array.from(required).filter((key) => !Object.hasOwn(properties ?? {}, key));
  if (missing.length && schema.additionalProperties === false) {
    return "z.never()";
  }
  const propertyNames = [...Object.keys(properties ?? {}), ...missing].sort();

  if (propertyNames.length === 0) {
    if (isSchemaObject(schema.additionalProperties)) {
      const expression = `z.record(z.string(), ${convertSchema(schema.additionalProperties, {
        ...context,
        path: `${context.path}/additionalProperties`,
        inProperty: false,
      })})`;
      return applyObjectConstraints(expression, schema, context);
    }
    if (schema.additionalProperties === true || schema.additionalProperties === undefined) {
      if (schema.additionalProperties === undefined) {
        addDiagnostic(
          context,
          "ambiguous.recordValue",
          "Object has no properties or additionalProperties schema; using unknown record values.",
          context.path,
        );
      }
      return applyObjectConstraints("z.record(z.string(), z.unknown())", schema, context);
    }
  }

  // An explicit `additionalProperties: true` allows extra keys even under strictObjects.
  const strict =
    schema.additionalProperties === false || (context.options.strictObjects && schema.additionalProperties !== true);
  const base = strict ? "z.strictObject" : "z.object";
  const lines = [`${base}({`];
  for (const propertyName of propertyNames) {
    const propertySchema = Object.hasOwn(properties ?? {}, propertyName)
      ? properties![propertyName]
      : (schema.additionalProperties ?? true);
    let propertyExpression =
      propertySchema === true
        ? "z.unknown()"
        : convertSchema(propertySchema, {
            ...context,
            path: `${context.path}/properties/${escapePointer(propertyName)}`,
            inProperty: true,
          });
    // .optional() after .default() would widen the output type to `T | undefined` although parsing fills it in.
    if (!required.has(propertyName) && !schemaHasDefault(propertySchema, context)) {
      propertyExpression += ".optional()";
    }
    lines.push(`  ${propertyKey(propertyName)}: ${propertyExpression},`);
  }
  lines.push("})");
  let expression = lines.join("\n");

  if (propertyNames.length > 0 && isSchemaObject(schema.additionalProperties)) {
    expression += `.catchall(${convertSchema(schema.additionalProperties, {
      ...context,
      path: `${context.path}/additionalProperties`,
      inProperty: false,
    })})`;
  }
  expression = applyObjectConstraints(expression, schema, context);
  return expression;
}

function convertEnum(values: unknown[], context: ConvertContext): string {
  if (values.length === 1) {
    return literalExpression(values[0], context, "unsafe.literal") ?? "z.unknown()";
  }

  if (values.every((value) => typeof value === "string")) {
    return `z.enum([${values.map((value) => JSON.stringify(value)).join(", ")}])`;
  }

  const literals = values.map((value) => literalExpression(value, context, "unsafe.literal") ?? "z.unknown()");
  return `z.union([${literals.join(", ")}])`;
}

function applyObjectConstraints(expression: string, schema: Record<string, unknown>, context: ConvertContext): string {
  let result = expression;
  if (isFiniteNumber(schema.minProperties)) {
    result += `.refine((value) => Object.keys(value).length >= ${schema.minProperties}, { message: "Expected at least ${schema.minProperties} properties." })`;
  }
  if (isFiniteNumber(schema.maxProperties)) {
    result += `.refine((value) => Object.keys(value).length <= ${schema.maxProperties}, { message: "Expected at most ${schema.maxProperties} properties." })`;
  }
  if (schema.propertyNames !== undefined) {
    context.helpers.add("propertyNames");
    const propertyNameSchema = convertSchema(schema.propertyNames, {
      ...context,
      path: `${context.path}/propertyNames`,
      inProperty: false,
    });
    result += `.superRefine((value, ctx) => __sdksmithPropertyNames(value, ctx, ${propertyNameSchema}))`;
  }
  const patternProperties = asRecord(schema.patternProperties);
  if (patternProperties) {
    const patterns: string[] = [];
    for (const key of Object.keys(patternProperties).sort()) {
      const regexp = regexpExpression(key, context, `${context.path}/patternProperties/${escapePointer(key)}`);
      if (!regexp) {
        continue;
      }
      const valueSchema = convertSchema(patternProperties[key], {
        ...context,
        path: `${context.path}/patternProperties/${escapePointer(key)}`,
        inProperty: false,
      });
      patterns.push(`[${regexp}, ${valueSchema}]`);
    }
    if (patterns.length > 0) {
      context.helpers.add("patternProperties");
      result += `.superRefine((value, ctx) => __sdksmithPatternProperties(value, ctx, [${patterns.join(", ")}]))`;
    }
  }
  const dependentRequired = asRecord(schema.dependentRequired);
  if (dependentRequired) {
    const dependencies: Record<string, unknown> = {};
    for (const key of Object.keys(dependentRequired).sort()) {
      const values = dependentRequired[key];
      if (Array.isArray(values) && values.every((item) => typeof item === "string")) {
        dependencies[key] = values.slice().sort();
      } else {
        addDiagnostic(
          context,
          "invalid.schema",
          "dependentRequired values must be string arrays.",
          `${context.path}/dependentRequired/${escapePointer(key)}`,
        );
      }
    }
    if (Object.keys(dependencies).length > 0) {
      context.helpers.add("dependentRequired");
      result += `.superRefine((value, ctx) => __sdksmithDependentRequired(value, ctx, ${literalObjectExpression(dependencies, 0)}))`;
    }
  }
  const dependentSchemas = asRecord(schema.dependentSchemas);
  if (dependentSchemas) {
    const entries: string[] = [];
    for (const key of Object.keys(dependentSchemas).sort()) {
      const child = convertSchema(dependentSchemas[key], {
        ...context,
        path: `${context.path}/dependentSchemas/${escapePointer(key)}`,
        inProperty: false,
      });
      entries.push(`[${JSON.stringify(key)}, ${child}]`);
    }
    if (entries.length > 0) {
      context.helpers.add("dependentSchemas");
      result += `.superRefine((value, ctx) => __sdksmithDependentSchemas(value, ctx, [${entries.join(", ")}]))`;
    }
  }
  return result;
}

function areBranchesProvablyDisjoint(branches: unknown[]): boolean {
  const signatures = branches.map(branchSignature);
  if (signatures.some((signature) => signature === undefined)) {
    return false;
  }
  for (let left = 0; left < signatures.length; left += 1) {
    for (let right = left + 1; right < signatures.length; right += 1) {
      if (!signaturesDisjoint(signatures[left]!, signatures[right]!)) {
        return false;
      }
    }
  }
  return true;
}

type BranchSignature =
  { kind: "type"; value: string } | { kind: "literal"; value: unknown } | { kind: "enum"; values: unknown[] };

function branchSignature(branch: unknown): BranchSignature | undefined {
  const object = asRecord(branch);
  if (!object) {
    return undefined;
  }
  if (Object.hasOwn(object, "const")) {
    return { kind: "literal", value: object.const };
  }
  if (Array.isArray(object.enum)) {
    return { kind: "enum", values: object.enum };
  }
  const { types } = normalizeTypeForSignature(object);
  return types.length === 1 ? { kind: "type", value: types[0]! } : undefined;
}

function normalizeTypeForSignature(schema: Record<string, unknown>): { types: string[] } {
  if (Array.isArray(schema.type)) {
    return { types: schema.type.filter((item): item is string => typeof item === "string") };
  }
  return typeof schema.type === "string" ? { types: [schema.type] } : { types: [] };
}

function signaturesDisjoint(left: BranchSignature, right: BranchSignature): boolean {
  if (left.kind === "type" && right.kind === "type") {
    return !typesOverlap(left.value, right.value);
  }
  const leftValues = signatureLiteralValues(left);
  const rightValues = signatureLiteralValues(right);
  if (leftValues && rightValues) {
    return !leftValues.some((leftValue) =>
      rightValues.some((rightValue) => jsonLiteral(leftValue) === jsonLiteral(rightValue)),
    );
  }
  if (leftValues && right.kind === "type") {
    return leftValues.every((value) => !typesOverlap(literalType(value), right.value));
  }
  if (rightValues && left.kind === "type") {
    return rightValues.every((value) => !typesOverlap(literalType(value), left.value));
  }
  return false;
}

function signatureLiteralValues(signature: BranchSignature): unknown[] | undefined {
  if (signature.kind === "literal") {
    return [signature.value];
  }
  if (signature.kind === "enum") {
    return signature.values;
  }
  return undefined;
}

function typesOverlap(left: string, right: string): boolean {
  return left === right || (left === "number" && right === "integer") || (right === "number" && left === "integer");
}

function literalType(value: unknown): string {
  if (Number.isInteger(value)) {
    return "integer";
  }
  if (typeof value === "number") {
    return "number";
  }
  if (value === null) {
    return "null";
  }
  return typeof value;
}

function discriminatorExpression(
  raw: unknown,
  branches: unknown[],
  expressions: string[],
  context: ConvertContext,
): string | undefined {
  const discriminator = asRecord(raw);
  const key = discriminator?.propertyName;
  if (!discriminator || typeof key !== "string") {
    return undefined;
  }
  const mapping = new Map<string, number>();
  const indices = new Map<string, number>();
  for (const [index, branch] of branches.entries()) {
    const schema = asRecord(branch);
    const ref = schema?.$ref;
    const target = typeof ref === "string" ? refTargetSchema(ref, context) : schema;
    const property = asRecord(asRecord(target?.properties)?.[key]);
    const values = Array.isArray(property?.enum) ? property.enum : [property?.const];
    for (const value of values) {
      if (typeof value === "string" || typeof value === "number") {
        mapping.set(String(value), index);
      }
    }
    if (typeof ref === "string" && ref.startsWith(schemaRefPrefix)) {
      const name = unescapePointer(ref.slice(schemaRefPrefix.length));
      indices.set(ref, index);
      indices.set(name, index);
      mapping.set(name, index);
    }
  }
  for (const [tag, target] of Object.entries(asRecord(discriminator.mapping) ?? {})) {
    const index = typeof target === "string" ? indices.get(target) : undefined;
    if (index === undefined) {
      return undefined;
    }
    mapping.set(tag, index);
  }
  const fallback =
    typeof discriminator.defaultMapping === "string" ? indices.get(discriminator.defaultMapping) : undefined;
  if (discriminator.defaultMapping !== undefined && fallback === undefined) {
    return undefined;
  }
  const covered = new Set([...mapping.values(), fallback]);
  if (branches.some((_, i) => !covered.has(i))) {
    return undefined;
  }
  context.helpers.add("discriminator");
  return `__sdksmithDiscriminator(${JSON.stringify(key)}, [${expressions.join(", ")}], ${JSON.stringify([...mapping])}, ${fallback})`;
}

function convertUnion(
  branches: unknown[],
  context: ConvertContext,
  keyword: "oneOf" | "anyOf",
  discriminator?: unknown,
): string {
  if (!branches.length) {
    return "z.never()";
  }
  const expressions = branches.map((branch, index) =>
    convertSchema(branch, { ...context, path: `${context.path}/${keyword}/${index}`, inProperty: false }),
  );
  if (discriminator !== undefined) {
    const expression = discriminatorExpression(discriminator, branches, expressions, context);
    if (expression) {
      return expression;
    }
    addDiagnostic(
      context,
      "unsupported.discriminator",
      "Cannot map the discriminator to the listed branches. Using ordinary union validation.",
      `${context.path}/discriminator`,
    );
  }
  const union = `z.union([${expressions.join(", ")}])`;
  if (keyword === "oneOf" && !areBranchesProvablyDisjoint(branches)) {
    context.helpers.add("oneOf");
    return `z.unknown().superRefine((value, ctx) => __sdksmithOneOf(value, ctx, [${expressions.join(", ")}])).pipe(${union})`;
  }
  return union;
}

function convertAllOf(branches: unknown[], context: ConvertContext): string {
  if (!branches.length) {
    return "z.unknown()";
  }
  const objectBranches = branches
    .map((branch) => asRecord(branch))
    .filter((branch): branch is Record<string, unknown> => !!branch);
  if (
    objectBranches.length === branches.length &&
    objectBranches.every(
      (branch) =>
        isObjectLikeBranch(branch) &&
        Object.keys(branch).every(
          (key) => ["type", "properties", "required"].includes(key) || annotationKeywords.has(key),
        ),
    )
  ) {
    const merged: Record<string, unknown> = { type: "object", properties: Object.create(null), required: [] };
    const properties = merged.properties as Record<string, unknown>;
    const required = merged.required as string[];
    for (const branch of objectBranches) {
      const branchProperties = asRecord(branch.properties) ?? {};
      for (const [key, value] of Object.entries(branchProperties)) {
        properties[key] = properties[key] === undefined ? value : { allOf: [properties[key], value] };
      }
      if (Array.isArray(branch.required)) {
        for (const item of branch.required) {
          if (typeof item === "string" && !required.includes(item)) {
            required.push(item);
          }
        }
      }
    }
    return convertObject(merged, context);
  }

  const expressions = branches.map((branch, index) =>
    convertSchema(branch, { ...context, path: `${context.path}/allOf/${index}`, inProperty: false }),
  );
  return expressions.reduce(intersection);
}

function isObjectLikeBranch(schema: Record<string, unknown>): boolean {
  return schema.type === "object" || schema.properties !== undefined;
}

// Keywords that only describe a schema; beside a $ref they change nothing that is validated.
const annotationKeywords = new Set([
  "description",
  "title",
  "summary",
  "examples",
  "example",
  "deprecated",
  "readOnly",
  "writeOnly",
  "$comment",
  "$anchor",
  "$defs",
  "$id",
  "$schema",
  "externalDocs",
]);

// Constraints a $ref sibling can add to any referenced schema with `.check()`.
const refCheckKeywords = new Set([
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
]);

function convertRef(ref: string, schema: Record<string, unknown>, context: ConvertContext): string {
  const siblings = Object.keys(schema).filter(
    (key) =>
      key !== "$ref" &&
      key !== "nullable" &&
      key !== "unevaluatedProperties" &&
      key !== "unevaluatedItems" &&
      !key.startsWith("x-") &&
      !annotationKeywords.has(key),
  );
  // OpenAPI 3.0 says keywords beside $ref are ignored; 3.1 (JSON Schema 2020-12) applies them.
  if (context.dialect !== "3.1") {
    for (const key of siblings) {
      addDiagnostic(
        context,
        "unsupported.refSibling",
        "Sibling keywords next to $ref are ignored in OpenAPI 3.0.",
        `${context.path}/${escapePointer(key)}`,
      );
    }
    return applyUnevaluated(applyNullable(refExpression(ref, context), schema), schema, context);
  }

  const structural = siblings.filter((key) => key !== "default" && !refCheckKeywords.has(key));
  let expression =
    structural.length > 0 ? convertRefWithSchema(ref, schema, structural, context) : refExpression(ref, context);
  expression = applyRefChecks(expression, schema, context);
  expression = applyNullable(expression, schema);
  const checked = applyUnevaluated(expression, schema, context);
  if (Object.hasOwn(schema, "default") || (checked !== expression && schemaHasDefault(schema, context))) {
    const target = refTargetSchema(ref, context);
    return applyDefault(checked, { ...target, ...schema }, context);
  }
  return checked;
}

const objectKeywords = new Set(["properties", "required", "additionalProperties", "type"]);

// Structural siblings join the target in an allOf; an acyclic object target is inlined so the properties merge.
function convertRefWithSchema(
  ref: string,
  schema: Record<string, unknown>,
  structural: string[],
  context: ConvertContext,
): string {
  const siblingSchema = Object.fromEntries(structural.map((key) => [key, schema[key]]));
  const target = refTargetSchema(ref, context);
  const extendsObject =
    structural.every((key) => objectKeywords.has(key)) && (siblingSchema.type ?? "object") === "object";
  if (extendsObject && target && isObjectLikeBranch(target) && target.allOf === undefined) {
    // Inlining a cyclic target would reference a schema inside its own definition.
    const cyclic = componentHasCycle(unescapePointer(ref.slice(schemaRefPrefix.length)), context.cycles);
    if (!cyclic) {
      return convertAllOf([target, { ...siblingSchema, type: "object" }], context);
    }
    return convertAllOf([{ $ref: ref }, openSiblingObject(siblingSchema, target)], context);
  }
  return convertAllOf([{ $ref: ref }, siblingSchema], context);
}

// Required names the siblings don't declare take the target's property schemas; extra keys stay allowed.
function openSiblingObject(
  siblingSchema: Record<string, unknown>,
  target: Record<string, unknown>,
): Record<string, unknown> {
  const siblingProperties = asRecord(siblingSchema.properties) ?? {};
  const targetProperties = asRecord(target.properties) ?? {};
  const required = Array.isArray(siblingSchema.required) ? siblingSchema.required : [];
  const borrowed = required.filter(
    (name): name is string => typeof name === "string" && !(name in siblingProperties) && name in targetProperties,
  );
  return {
    additionalProperties: true,
    ...siblingSchema,
    type: "object",
    properties: { ...Object.fromEntries(borrowed.map((name) => [name, targetProperties[name]])), ...siblingProperties },
  };
}

interface RefCheck {
  check: string;
  predicate: string;
  message: string;
}

function applyRefChecks(expression: string, schema: Record<string, unknown>, context: ConvertContext): string {
  const checks = refChecks(schema, context);
  const target = typeof schema.$ref === "string" ? refTargetSchema(schema.$ref, context) : undefined;
  // `.check(z.maxLength())` doesn't type-check on a nullable schema, and the refinements would see null.
  const nullable = target !== undefined && schemaAllowsNull(target);
  const guard = nullable ? "value === null || " : "";
  let result = expression;
  if (nullable) {
    for (const { predicate, message } of checks) {
      result += `.refine((value) => ${guard}${predicate}, { message: ${JSON.stringify(message)} })`;
    }
  } else if (checks.length > 0) {
    result += `.check(${checks.map(({ check }) => check).join(", ")})`;
  }
  if (schema.uniqueItems === true) {
    context.helpers.add("uniqueItems");
    const call = "__sdksmithUniqueItems(value as unknown[], ctx)";
    result += `.superRefine((value, ctx) => ${nullable ? `{ if (value !== null) ${call}; }` : call})`;
  }
  for (const [keyword, operator, bound] of [
    ["minProperties", ">=", "at least"],
    ["maxProperties", "<=", "at most"],
  ] as const) {
    const limit = schema[keyword];
    if (isFiniteNumber(limit)) {
      result += `.refine((value) => ${guard}Object.keys(value as object).length ${operator} ${limit}, { message: "Expected ${bound} ${limit} properties." })`;
    }
  }
  return result;
}

function refChecks(schema: Record<string, unknown>, context: ConvertContext): RefCheck[] {
  const checks: RefCheck[] = [];
  const messageFor = (keyword: string, fallback: string): { argument: string; message: string } => {
    const custom = errorMessageFor(schema, keyword);
    return { argument: custom ? `, ${JSON.stringify(custom)}` : "", message: custom ?? fallback };
  };
  for (const [keyword, check, operator] of [
    ["minLength", "minLength", ">="],
    ["maxLength", "maxLength", "<="],
    ["minItems", "minLength", ">="],
    ["maxItems", "maxLength", "<="],
  ] as const) {
    const limit = schema[keyword];
    if (isFiniteNumber(limit)) {
      const { argument, message } = messageFor(keyword, `Expected length ${operator} ${limit}.`);
      checks.push({
        check: `z.${check}(${limit}${argument})`,
        predicate: `value.length ${operator} ${limit}`,
        message,
      });
    }
  }
  if (typeof schema.pattern === "string") {
    const regexp = regexpExpression(schema.pattern, context, `${context.path}/pattern`);
    if (regexp) {
      const { argument, message } = messageFor("pattern", `Expected to match ${schema.pattern}.`);
      checks.push({ check: `z.regex(${regexp}${argument})`, predicate: `${regexp}.test(value)`, message });
    }
  }
  for (const [keyword, check, operator] of [
    ["minimum", "gte", ">="],
    ["exclusiveMinimum", "gt", ">"],
    ["maximum", "lte", "<="],
    ["exclusiveMaximum", "lt", "<"],
  ] as const) {
    const limit = schema[keyword];
    if (isFiniteNumber(limit)) {
      checks.push({
        check: `z.${check}(${limit})`,
        predicate: `value ${operator} ${limit}`,
        message: `Expected ${operator} ${limit}.`,
      });
    }
  }
  if (isFiniteNumber(schema.multipleOf)) {
    const divisor = schema.multipleOf;
    checks.push({
      check: `z.multipleOf(${divisor})`,
      predicate: `Math.abs(value / ${divisor} - Math.round(value / ${divisor})) < 1e-9`,
      message: `Expected a multiple of ${divisor}.`,
    });
  }
  return checks;
}

function schemaAllowsNull(schema: Record<string, unknown>): boolean {
  return (
    schema.nullable === true || schema.type === "null" || (Array.isArray(schema.type) && schema.type.includes("null"))
  );
}

function refTargetSchema(ref: string, context: ConvertContext): Record<string, unknown> | undefined {
  if (!ref.startsWith(schemaRefPrefix)) {
    return undefined;
  }
  return asRecord(context.schemas[unescapePointer(ref.slice(schemaRefPrefix.length))]);
}

function refExpression(ref: string, context: ConvertContext): string {
  if (!ref.startsWith(schemaRefPrefix)) {
    if (ref.startsWith("#") && context.dialect === "3.1") {
      addDiagnostic(context, "invalid.ref", `Unresolved local reference "${ref}".`, `${context.path}/$ref`);
    } else {
      addDiagnostic(
        context,
        "unsupported.externalRef",
        "External references are not supported.",
        `${context.path}/$ref`,
      );
    }
    return "z.unknown()";
  }

  const target = unescapePointer(ref.slice(schemaRefPrefix.length));
  const targetName = context.names.schemaNames.get(target);
  if (!targetName) {
    context.diagnostics.push({
      level: "error",
      code: "invalid.ref",
      path: `${context.path}/$ref`,
      message: `Reference target "${target}" was not found in components.schemas.`,
    });
    return "z.unknown()";
  }

  const edge = `${context.componentName ?? ""}->${target}`;
  const currentOrder = context.componentName ? (context.names.order.get(context.componentName) ?? 0) : 0;
  const targetOrder = context.names.order.get(target) ?? 0;
  return context.componentName && (context.cycles.has(edge) || targetOrder > currentOrder)
    ? `z.lazy(() => ${targetName})`
    : targetName;
}

// An edge is on a cycle when both ends share a strongly connected component (of size > 1, or a self-loop).
export function findCycleEdges(schemas: SchemaMap): Set<string> {
  const graph = new Map<string, Set<string>>();
  for (const [name, schema] of Object.entries(schemas)) {
    graph.set(name, collectRefs(schema));
  }

  const sccId = computeStronglyConnectedComponents(graph);
  const sccSize = new Map<number, number>();
  for (const id of sccId.values()) {
    sccSize.set(id, (sccSize.get(id) ?? 0) + 1);
  }

  const cycleEdges = new Set<string>();
  for (const [from, targets] of graph.entries()) {
    const fromScc = sccId.get(from);
    if (fromScc === undefined) {
      continue;
    }
    for (const to of targets) {
      const toScc = sccId.get(to);
      if (toScc === fromScc && (from === to || (sccSize.get(fromScc) ?? 0) > 1)) {
        cycleEdges.add(`${from}->${to}`);
      }
    }
  }
  return cycleEdges;
}

export function componentHasCycle(componentName: string, cycles: Set<string>): boolean {
  for (const edge of cycles) {
    if (edge.startsWith(`${componentName}->`)) {
      return true;
    }
  }
  return false;
}

// Iterative, so deeply nested untrusted schemas can't overflow the stack.
function collectRefs(schema: unknown): Set<string> {
  const refs = new Set<string>();
  const stack: unknown[] = [schema];
  while (stack.length > 0) {
    const object = asRecord(stack.pop());
    if (!object) {
      continue;
    }
    if (typeof object.$ref === "string" && object.$ref.startsWith(schemaRefPrefix)) {
      refs.add(unescapePointer(object.$ref.slice(schemaRefPrefix.length)));
    }
    for (const child of Object.values(object)) {
      if (Array.isArray(child)) {
        stack.push(...child);
      } else {
        stack.push(child);
      }
    }
  }
  return refs;
}

// Tarjan's algorithm with an explicit stack, so long $ref chains can't overflow the call stack.
function computeStronglyConnectedComponents(graph: Map<string, Set<string>>): Map<string, number> {
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccId = new Map<string, number>();
  let nextIndex = 0;
  let nextSccId = 0;

  for (const start of graph.keys()) {
    if (index.has(start)) {
      continue;
    }

    const work: { node: string; iterator: Iterator<string> }[] = [
      { node: start, iterator: (graph.get(start) ?? new Set<string>()).values() },
    ];
    index.set(start, nextIndex);
    lowlink.set(start, nextIndex);
    nextIndex += 1;
    stack.push(start);
    onStack.add(start);

    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const next = frame.iterator.next();
      if (!next.done) {
        const child = next.value;
        if (!index.has(child)) {
          index.set(child, nextIndex);
          lowlink.set(child, nextIndex);
          nextIndex += 1;
          stack.push(child);
          onStack.add(child);
          work.push({ node: child, iterator: (graph.get(child) ?? new Set<string>()).values() });
        } else if (onStack.has(child)) {
          lowlink.set(frame.node, Math.min(lowlink.get(frame.node)!, index.get(child)!));
        }
        continue;
      }

      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1]!;
        lowlink.set(parent.node, Math.min(lowlink.get(parent.node)!, lowlink.get(frame.node)!));
      }

      if (lowlink.get(frame.node) === index.get(frame.node)) {
        for (;;) {
          const member = stack.pop()!;
          onStack.delete(member);
          sccId.set(member, nextSccId);
          if (member === frame.node) {
            break;
          }
        }
        nextSccId += 1;
      }
    }
  }

  return sccId;
}

// Honored beside allOf/anyOf/oneOf/enum too, as real specs use it, though OpenAPI 3.0.3 requires a `type`.
function applyNullable(expression: string, schema: Record<string, unknown>): string {
  return schema.nullable === true ? `${expression}.nullable()` : expression;
}

function applyDefault(expression: string, schema: Record<string, unknown>, context: ConvertContext): string {
  if (!Object.hasOwn(schema, "default")) {
    return expression;
  }
  const literal = jsonLiteral(schema.default);
  if (literal === undefined) {
    addDiagnostic(context, "unsafe.default", "Default value cannot be emitted safely.", `${context.path}/default`);
    return expression;
  }
  if (!isDefaultCompatible(schema, schema.default)) {
    addDiagnostic(
      context,
      "unsafe.default",
      "Default value is not compatible with the schema.",
      `${context.path}/default`,
    );
    return expression;
  }
  return `${expression}.default(${literal})`;
}

// Predicates see the whole input. Sibling keys are allowed unless explicitly forbidden.
function predicateContext(context: ConvertContext): ConvertContext {
  return context.options.strictObjects
    ? { ...context, options: { ...context.options, strictObjects: false } }
    : context;
}

function applyConditional(expression: string, schema: Record<string, unknown>, context: ConvertContext): string {
  if (schema.if === undefined) {
    return expression;
  }
  context = predicateContext(context);
  context.helpers.add("conditional");
  const ifSchema = convertSchema(schema.if, {
    ...context,
    path: `${context.path}/if`,
    inProperty: false,
  });
  const thenSchema =
    schema.then === undefined
      ? "undefined"
      : convertSchema(schema.then, { ...context, path: `${context.path}/then`, inProperty: false });
  const elseSchema =
    schema.else === undefined
      ? "undefined"
      : convertSchema(schema.else, { ...context, path: `${context.path}/else`, inProperty: false });
  return `z.unknown().superRefine((value, ctx) => __sdksmithConditional(value, ctx, ${ifSchema}, ${thenSchema}, ${elseSchema})).pipe(${expression})`;
}

function isDefaultCompatible(schema: Record<string, unknown>, value: unknown): boolean {
  if (schema.const !== undefined) {
    return jsonLiteral(schema.const) === jsonLiteral(value);
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.some((item) => jsonLiteral(item) === jsonLiteral(value));
  }
  const typeInfo = normalizeTypeForSignature(schema);
  const types = typeInfo.types.filter((type) => type !== "null");
  const nullable = Array.isArray(schema.type) ? schema.type.includes("null") : schema.nullable === true;
  if (value === null) {
    return nullable || types.includes("null");
  }
  if (types.length === 0) {
    return true;
  }
  if (types.includes("integer")) {
    return Number.isInteger(value);
  }
  if (types.includes("number")) {
    return typeof value === "number" && Number.isFinite(value);
  }
  if (types.includes("string")) {
    return typeof value === "string";
  }
  if (types.includes("boolean")) {
    return typeof value === "boolean";
  }
  if (types.includes("array")) {
    return Array.isArray(value);
  }
  if (types.includes("object")) {
    return !!asRecord(value);
  }
  return true;
}

function literalExpression(value: unknown, context: ConvertContext, code: "unsafe.literal"): string | undefined {
  const literal = jsonLiteral(value);
  if (literal === undefined) {
    addDiagnostic(context, code, "Literal value cannot be emitted safely.", context.path);
    return undefined;
  }
  if (Array.isArray(value) || asRecord(value)) {
    const stable = stableJson(value);
    if (stable === undefined) {
      addDiagnostic(context, code, "Literal value cannot be emitted safely.", context.path);
      return undefined;
    }
    context.helpers.add("literal");
    return `z.custom((value) => __sdksmithStableJson(value) === ${JSON.stringify(stable)})`;
  }
  return `z.literal(${literal})`;
}

function regexpExpression(pattern: string, context: ConvertContext, path: string): string | undefined {
  try {
    new RegExp(pattern);
    return `new RegExp(${JSON.stringify(pattern)})`;
  } catch {
    addDiagnostic(context, "invalid.schema", "Regular expression pattern is not valid JavaScript.", path);
    return undefined;
  }
}

function addDiagnostic(context: ConvertContext, code: string, message: string, path: string | undefined): void {
  context.diagnostics.push(diagnostic(code, message, path, context.options));
}

function addInvalidSchema(context: ConvertContext, message: string): void {
  context.diagnostics.push({
    level: "error",
    code: "invalid.schema",
    path: context.path,
    message,
  });
}
