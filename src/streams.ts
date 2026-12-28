import type { SharedContext } from "./core.js";
import { asRecord, unescapePointer } from "./emit.js";

interface StreamFormat {
  format: "sse" | "lines" | "sequence";
  jsonData?: boolean | string[];
  buffered?: string[];
}
export type StreamMap = Record<string, Record<string, StreamFormat>>;

function combineFields(base: Record<string, unknown>, extra: Record<string, unknown>) {
  return {
    properties: { ...asRecord(base.properties), ...asRecord(extra.properties) },
    required: [
      ...new Set([
        ...(Array.isArray(base.required) ? base.required : []),
        ...(Array.isArray(extra.required) ? extra.required : []),
      ]),
    ],
  };
}

function resolve(value: unknown, collection: Record<string, unknown>, kind: string): unknown {
  let current = asRecord(value);
  const prefix = `#/components/${kind}/`;
  const seen = new Set<string>();
  while (typeof current?.$ref === "string" && current.$ref.startsWith(prefix) && !seen.has(current.$ref)) {
    const ref = current.$ref;
    seen.add(ref);
    const target = asRecord(collection[unescapePointer(ref.slice(prefix.length))]);
    if (!target) {
      break;
    }
    const { $ref, ...siblings } = current;
    current = { ...target, ...siblings };
    if (kind === "schemas" && (target.properties || siblings.properties || target.required || siblings.required)) {
      Object.assign(current, combineFields(target, siblings));
    }
  }
  return current ?? value;
}

// Collect fields from simple allOf event fragments without expanding recursive schemas.
function eventShape(raw: unknown, shared: SharedContext, seen = new Set<unknown>()) {
  const event = asRecord(resolve(raw, shared.schemas, "schemas"));
  if (!event || !Array.isArray(event.allOf) || seen.has(event.allOf)) {
    return event;
  }
  const { allOf, ...base } = event;
  seen.add(allOf);
  for (const member of allOf) {
    const part = eventShape(member, shared, seen);
    if (
      !part ||
      (part.type !== undefined && part.type !== "object") ||
      Object.keys(part).some((key) => !["type", "properties", "required", "title", "description"].includes(key))
    ) {
      return event;
    }
    const fields = combineFields(part, base);
    for (const [key, field] of Object.entries(asRecord(part.properties) ?? {})) {
      const existing = asRecord(base.properties)?.[key];
      if (existing === undefined) {
        continue;
      }
      if (key !== "data") {
        fields.properties[key] = { allOf: [field, existing] };
      } else if (asRecord(field)?.contentSchema !== undefined) {
        fields.properties[key] = field;
      }
    }
    Object.assign(base, fields);
  }
  return base;
}

// A shared event may declare the string type and a second fragment narrow it to a literal.
function eventNames(raw: unknown, shared: SharedContext): string[] {
  let names: string[] | undefined;
  const stack = [raw];
  const seen = new Set<unknown>();
  while (stack.length) {
    const tag = asRecord(resolve(stack.pop(), shared.schemas, "schemas"));
    if (!tag) {
      continue;
    }
    if (Array.isArray(tag.allOf) && !seen.has(tag.allOf)) {
      seen.add(tag.allOf);
      stack.push(...tag.allOf);
    }
    if (tag.const === undefined && !Array.isArray(tag.enum)) {
      continue;
    }
    const values = (Array.isArray(tag.enum) ? tag.enum : [tag.const]).filter(
      (value): value is string => typeof value === "string",
    );
    names = names ? names.filter((name) => values.includes(name)) : values;
  }
  return names ?? [];
}

// An SSE item can specialize a shared event schema with one branch per event name.
// Decode data only for the branches that declare JSON, before validating the full event.
function eventItems(item: unknown, shared: SharedContext): { info: StreamFormat; schema: unknown } {
  const plain = { info: { format: "sse" as const }, schema: item };
  const event = eventShape(item, shared);
  if (!event) {
    return plain;
  }
  const keyword = Array.isArray(event.oneOf) ? "oneOf" : "anyOf";
  const { [keyword]: variants, ...base } = event;
  const members = Array.isArray(variants) ? variants : [{}];
  const jsonEvents: string[] = [];
  let count = 0;
  const branches = members.map((member) => {
    const branch = eventShape(member, shared);
    if (!branch) {
      return member;
    }
    const { properties, required } = combineFields(base, branch);
    const data = asRecord(resolve(properties.data, shared.schemas, "schemas"));
    if (data?.contentSchema !== undefined) {
      count++;
      properties.data = data.contentSchema;
      jsonEvents.push(...eventNames(properties.event, shared));
    }
    return { ...base, ...branch, type: "object", properties, required };
  });
  if (!count) {
    return plain;
  }
  const jsonData = count === members.length ? true : jsonEvents;
  const schema = Array.isArray(variants) ? { [keyword]: branches } : branches[0];
  return { info: { format: "sse", jsonData }, schema };
}

// Event fields are strings on the wire. A JSON data field has the inner schema on both SDK surfaces.
export function streamItems(content: unknown, shared: SharedContext) {
  const streams = new Map<string, { info: StreamFormat; schema: unknown }>();
  for (const [name, value] of Object.entries(asRecord(content) ?? {})) {
    const item = asRecord(value)?.itemSchema;
    if (item === undefined) {
      continue;
    }
    const type = name.split(";")[0]!.trim().toLowerCase();
    if (type === "text/event-stream") {
      streams.set(name, eventItems(item, shared));
    } else if (/^application\/(?:jsonl|jsonlines|(?:x-)?ndjson)$/.test(type)) {
      streams.set(name, { info: { format: "lines" }, schema: item });
    } else if (/^application\/(?:.+\+)?json-seq$/.test(type)) {
      streams.set(name, { info: { format: "sequence" }, schema: item });
    }
  }
  return streams;
}

/** Framing metadata for clients without runtime schemas and for MCP tool selection. */
export function operationStreams(operation: Record<string, unknown>, shared: SharedContext) {
  const streams: StreamMap = {};
  let streamSuccess = false;
  let otherSuccess = false;
  const responses = Object.entries(asRecord(operation.responses) ?? {});
  const hasSuccessStatus = responses.some(([status]) => status.startsWith("2"));
  for (const [status, raw] of responses) {
    const response = asRecord(resolve(raw, asRecord(shared.components.responses) ?? {}, "responses"));
    const content = asRecord(response?.content) ?? {};
    const items = streamItems(content, shared);
    if (items.size) {
      const buffered = Object.keys(content).filter(
        (name) => !items.has(name) && shared.options.mediaTypes.includes(name),
      );
      streams[status] = Object.fromEntries(
        [...items].map(([name, { info }]) => [name, buffered.length ? { ...info, buffered } : info]),
      );
    }
    if (status.startsWith("2") || (!hasSuccessStatus && status === "default")) {
      if (items.size) {
        streamSuccess = true;
      }
      if (!items.size || Object.keys(content).some((name) => !items.has(name) && name === "application/json")) {
        otherSuccess = true;
      }
    }
  }
  return { streams: Object.keys(streams).length ? streams : undefined, streamOnly: streamSuccess && !otherSuccess };
}
