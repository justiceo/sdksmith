import type { NameMaps, ResolvedOptions } from "./core.js";
import { asRecord, propertyKey, unescapePointer } from "./emit.js";
import { resolvePointer } from "./json.js";
import type { OperationEntry } from "./operations.js";

export interface ClientFunction {
  name: string;
  entry: OperationEntry;
}

interface IndexContext {
  document?: Record<string, unknown>;
  names: NameMaps;
  options: ResolvedOptions;
}

const schemaPrefix = "#/components/schemas/";
const parts = { path: "params", query: "query", querystring: "query", header: "headers", cookie: "cookies" };
const partOrder = ["params", "query", "headers", "cookies"];
/** An object with more fields than this is cut short: the index is to find a function with, not to replace its types. */
const maxFields = 12;
const maxSummary = 160;
const untagged = "Other";

/**
 * api/client.md: every function of the client on one line (its input, what it requests, what it returns), for a
 * coding agent that is to call the API. Each is listed as the method of `createClient(config)` it is. `modules` are
 * the import paths of the client and of the schemas' types.
 */
export function clientIndex(
  functions: ClientFunction[],
  context: IndexContext,
  modules: { client: string; schema: string },
): string {
  const info = asRecord(context.document?.info);
  const title = (typeof info?.title === "string" && oneLine(info.title)) || "API";
  const version = typeof info?.version === "string" ? ` ${oneLine(info.version)}` : "";
  const server = asRecord((context.document?.servers as unknown[] | undefined)?.[0])?.url;
  // A relative or templated server URL is not one to call.
  const baseUrl = typeof server === "string" && /^https?:\/\/[^{]+$/.test(server) ? server : "https://api.example.com";
  const [first] = functions;
  // What the header says of the client depends on how it was generated.
  const checked = context.options.clientValidation === "none" ? "as it was received" : "checked against its schema";
  const named = context.options.includeInferredTypes ? ` A named one is exported by \`${modules.schema}\`.` : "";
  const example = first && inputText(first.entry, context) ? "input); // `input` as listed below" : ");";
  const lines = [
    "<!-- AUTO-GENERATED FILE. DO NOT EDIT. -->",
    "",
    `# ${title} client`,
    "",
    `The functions of \`${modules.client}\`, generated from ${title}${version}, as the methods of \`createClient(config)\`.`,
    "Each takes one object with the parts listed for it: `params` (path parameters), `query`, `headers`, `cookies` and",
    "`body` (sent as JSON).",
    "",
    "```ts",
    `import { createClient } from "${modules.client}";`,
    "",
    `const api = createClient({ baseUrl: ${JSON.stringify(baseUrl)} });`,
    ...(first
      ? [
          `const result = await api.${first.name}(${example}`,
          "if (result.success) {",
          `  console.log(result.data); // the response body, ${checked}`,
          "} else {",
          "  console.error(result.status, result.error); // `error` is the body of a documented error response",
          "}",
        ]
      : []),
    "```",
    "",
    "- `bearerToken` in the config is sent to the operations that list `Auth`. Other credentials go in its `headers`.",
    "- `throwOnError: true` in the config makes a call return the data, and throw a `ClientError` otherwise.",
    ...(first
      ? [
          `- Each is also exported on its own, with the config first: \`${first.name}(config${example.startsWith("input") ? ", input" : ""})\`.`,
        ]
      : []),
    `- The types below are a summary.${named}`,
    "  The exact input of a function is the type of its parameter.",
  ];
  const groups = new Map<string, string[]>();
  for (const item of functions) {
    const [tag] = Array.isArray(item.entry.operation.tags) ? item.entry.operation.tags : [];
    const group = (typeof tag === "string" && oneLine(tag)) || untagged;
    groups.set(group, [...(groups.get(group) ?? []), functionLine(item, context)]);
  }
  const isGrouped = groups.size > 1 || !groups.has(untagged);
  // Operations without a tag come last, whichever path they are at.
  const other = groups.get(untagged);
  groups.delete(untagged);
  for (const [group, items] of [...groups, ...(other ? [[untagged, other] as const] : [])]) {
    lines.push("", `## ${isGrouped ? group : "Functions"}`, "", ...items);
  }
  return `${lines.join("\n")}\n`;
}

/** Text from the document on one line: in a file that agents read, it must not start lines of its own. */
function oneLine(text: string): string {
  return text.replace(/[\n\r\u2028\u2029]+/g, " ").trim();
}

function functionLine({ name, entry }: ClientFunction, context: IndexContext): string {
  const { operation } = entry;
  const summary = summaryText(operation.summary) || summaryText(operation.description);
  const responses = entry.statuses.map((status) => [status, responseText(operation, status, context)] as const);
  const documented = responses.filter(([status]) => status.startsWith("2"));
  // With no 2xx documented, the client reads a successful response as the default one.
  const successes = documented.length > 0 ? documented : responses.filter(([status]) => status === "default");
  const returns = [...new Set(successes.map(([, type]) => type ?? "void"))].join(" | ") || "void";
  const errors = responses.filter(([status, type]) => !status.startsWith("2") && type !== undefined);
  const security = entry.security.map((requirement) =>
    Object.entries(asRecord(requirement) ?? {})
      .map(([scheme, scopes]) =>
        Array.isArray(scopes) && scopes.length > 0 ? `${scheme} (${scopes.join(", ")})` : scheme,
      )
      .join(" and "),
  );
  const sentences = [
    `${entry.method.toUpperCase()} ${entry.pathKey}`,
    ...(summary ? [summary] : []),
    `Returns \`${returns}\``,
    ...(errors.length > 0 ? [`Errors: ${errors.map(([status, type]) => `${status} \`${type}\``).join(", ")}`] : []),
    ...(security.length > 0
      ? [`Auth: ${[...new Set(security)].map((schemes) => schemes || "none").join(", or ")}`]
      : []),
    ...(operation.deprecated === true ? ["Deprecated"] : []),
  ];
  const text = sentences.map((sentence) => (sentence.endsWith("...") ? sentence : `${sentence}.`)).join(" ");
  return oneLine(`- \`${name}(${inputText(entry, context)})\`: ${text}`);
}

/** The first line of a summary or description, without markup, cut short when it is long. */
function summaryText(value: unknown): string {
  const [line = ""] = typeof value === "string" ? value.trim().split("\n") : [];
  const plain = line
    .replace(/<[^>]+>/g, "")
    .replace(/[.\s]+$/, "")
    .trim();
  return plain.length > maxSummary ? `${plain.slice(0, maxSummary).trimEnd()}...` : plain;
}

/** Every required field, and the optional ones until there are `maxFields` in all. */
function shortList(fields: { text: string; required: boolean }[]): string {
  let optional = maxFields - fields.filter(({ required }) => required).length;
  const shown = fields.filter(({ required }) => required || optional-- > 0).map(({ text }) => text);
  return `{ ${[...shown, ...(shown.length < fields.length ? ["..."] : [])].join(", ")} }`;
}

/** The object a function takes, or nothing when the operation has no parameters and no body. */
function inputText(entry: OperationEntry, context: IndexContext): string {
  const fields = new Map<string, { text: string; required: boolean }[]>();
  let query: string | undefined;
  const declared = [entry.pathItem.parameters, entry.operation.parameters].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  // An operation's parameter replaces the path item's of the same name and place.
  const parameters = new Map<string, Record<string, unknown>>();
  for (const item of declared) {
    const parameter = resolved(item, context);
    if (parameter) {
      parameters.set(`${parameter.in}:${parameter.name}`, parameter);
    }
  }
  for (const parameter of parameters.values()) {
    const part = parts[String(parameter.in) as keyof typeof parts];
    const schema = parameter.schema ?? Object.values(asRecord(parameter.content) ?? {}).map(mediaSchema)[0];
    const required = parameter.required === true || parameter.in === "path";
    const type = typeText(schema, context, parameter.in === "querystring");
    if (parameter.in === "querystring") {
      // The whole query string is one value.
      query = `query${required ? "" : "?"}: ${type}`;
    } else if (part && typeof parameter.name === "string") {
      const name = parameter.in === "header" ? parameter.name.toLowerCase() : parameter.name;
      const text = `${propertyKey(name)}${required ? "" : "?"}: ${type}`;
      fields.set(part, [...(fields.get(part) ?? []), { text, required }]);
    }
  }
  const input = partOrder.flatMap((part) => {
    const list = fields.get(part);
    if (part === "query" && query !== undefined) {
      return [query];
    }
    const optional = list?.some(({ required }) => required) ? "" : "?";
    return list ? [`${part}${optional}: ${shortList(list)}`] : [];
  });
  const body = resolved(entry.operation.requestBody, context);
  const content = asRecord(body?.content) ?? {};
  // The client sends JSON: a body of another media type is not part of its input.
  const media = context.options.mediaTypes.find((mediaType) => content[mediaType] !== undefined);
  if (media !== undefined) {
    input.push(`body${body?.required === true ? "" : "?"}: ${typeText(mediaSchema(content[media]), context, true)}`);
  }
  return input.length > 0 ? `{ ${input.join(", ")} }` : "";
}

/** The type of a documented response's body: "void" without one, and undefined for an error without one. */
function responseText(operation: Record<string, unknown>, status: string, context: IndexContext): string | undefined {
  const response = resolved(asRecord(operation.responses)?.[status], context);
  const content = asRecord(response?.content) ?? {};
  const media = context.options.mediaTypes.find((mediaType) => content[mediaType] !== undefined);
  if (media !== undefined && mediaSchema(content[media]) !== undefined) {
    return typeText(mediaSchema(content[media]), context, status.startsWith("2"));
  }
  const stream = Object.values(content)
    .map((item) => asRecord(item)?.itemSchema)
    .find((schema) => schema !== undefined);
  if (stream !== undefined) {
    return `AsyncIterable<${typeText(stream, context, false)}>`;
  }
  return status.startsWith("2") ? (Object.keys(content).length > 0 ? "unknown" : "void") : undefined;
}

function mediaSchema(media: unknown): unknown {
  return asRecord(media)?.schema;
}

/** A parameter, request body or response, in place of a reference to it. */
function resolved(value: unknown, context: IndexContext): Record<string, unknown> | undefined {
  let object = asRecord(value);
  for (let hops = 0; typeof object?.$ref === "string" && hops < 20; hops += 1) {
    object = asRecord(resolvePointer(context.document, object.$ref));
  }
  return object;
}

/** A schema as a TypeScript-like type. `expand` writes the fields of an object out, one level deep. */
function typeText(schema: unknown, context: IndexContext, expand: boolean): string {
  const object = asRecord(schema);
  if (!object) {
    return schema === false ? "never" : "unknown";
  }
  if (typeof object.$ref === "string") {
    const name = object.$ref.startsWith(schemaPrefix) ? unescapePointer(object.$ref.slice(schemaPrefix.length)) : "";
    return name ? (context.names.typeNames.get(name) ?? name) : "unknown";
  }
  const types = (Array.isArray(object.type) ? object.type : [object.type]).filter((type) => type !== undefined);
  const isNullable = object.nullable === true || types.includes("null");
  const text = valueText(
    object,
    types.filter((type) => type !== "null"),
    context,
    expand,
  );
  return isNullable && text !== "unknown" ? `${text} | null` : text;
}

function valueText(object: Record<string, unknown>, types: unknown[], context: IndexContext, expand: boolean): string {
  if (object.const !== undefined) {
    return JSON.stringify(object.const);
  }
  if (Array.isArray(object.enum) && object.enum.length > 0 && object.enum.length <= maxFields) {
    return object.enum.map((value) => JSON.stringify(value)).join(" | ");
  }
  for (const [keyword, joiner] of [
    ["allOf", " & "],
    ["oneOf", " | "],
    ["anyOf", " | "],
  ] as const) {
    const branches = object[keyword];
    if (Array.isArray(branches) && branches.length > 0) {
      const texts = [...new Set(branches.map((branch) => typeText(branch, context, false)))];
      // `&` binds tighter than `|`, so a union among the parts of an intersection is put in brackets.
      return texts.map((text) => (joiner === " & " && text.includes(" | ") ? `(${text})` : text)).join(joiner);
    }
  }
  if (types.length > 1) {
    return [...new Set(types.map((type) => valueText(object, [type], context, false)))].join(" | ");
  }
  const [type = object.properties !== undefined ? "object" : object.items !== undefined ? "array" : undefined] = types;
  if (type === "array") {
    const item = typeText(object.items, context, false);
    return /[ |&]/.test(item) ? `(${item})[]` : `${item}[]`;
  }
  if (type === "object") {
    const required = new Set(Array.isArray(object.required) ? object.required : []);
    const fields = Object.entries(asRecord(object.properties) ?? {}).map(([name, property]) => ({
      text: `${propertyKey(name)}${required.has(name) ? "" : "?"}: ${typeText(property, context, false)}`,
      required: required.has(name),
    }));
    return expand && fields.length > 0 ? shortList(fields) : "object";
  }
  return type === "integer"
    ? "number"
    : type === "string" || type === "number" || type === "boolean"
      ? type
      : "unknown";
}
