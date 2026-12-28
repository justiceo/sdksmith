import type { SharedContext } from "./core.js";
import { asRecord, unescapePointer } from "./emit.js";

interface StreamFormat {
  format: "sse" | "lines" | "sequence";
  jsonData?: boolean | string[];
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

// An SSE item can specialize a shared event schema with one branch per event name.
// Decode data only for the branches that declare JSON, before validating the full event.
function eventItems(item: unknown, shared: SharedContext): { info: StreamFormat; schema: unknown } {
  const plain = { info: { format: "sse" as const }, schema: item };
  const event = asRecord(resolve(item, shared.schemas, "schemas"));
  if (!event) {
    return plain;
  }
  const keyword = Array.isArray(event.oneOf) ? "oneOf" : "anyOf";
  const { [keyword]: variants, ...base } = event;
  const members = Array.isArray(variants) ? variants : [{}];
  const jsonEvents: string[] = [];
  let count = 0;
  const branches = members.map((member) => {
    const branch = asRecord(resolve(member, shared.schemas, "schemas"));
    if (!branch) {
      return member;
    }
    const { properties, required } = combineFields(base, branch);
    const data = asRecord(resolve(properties.data, shared.schemas, "schemas"));
    if (data?.contentSchema !== undefined) {
      count++;
      properties.data = data.contentSchema;
      const tag = asRecord(resolve(properties.event, shared.schemas, "schemas"));
      for (const name of Array.isArray(tag?.enum) ? tag.enum : [tag?.const]) {
        if (typeof name === "string") {
          jsonEvents.push(name);
        }
      }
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
      streams[status] = Object.fromEntries([...items].map(([name, { info }]) => [name, info]));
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
