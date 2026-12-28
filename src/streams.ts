import type { SharedContext } from "./core.js";
import { asRecord, unescapePointer } from "./emit.js";

interface StreamFormat {
  format: "sse" | "lines" | "sequence";
  jsonData?: boolean;
}
export type StreamMap = Record<string, Record<string, StreamFormat>>;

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
  }
  return current ?? value;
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
      const event = asRecord(resolve(item, shared.schemas, "schemas"));
      const properties = asRecord(event?.properties);
      const data = asRecord(resolve(properties?.data, shared.schemas, "schemas"));
      const jsonData = data?.contentSchema !== undefined;
      const schema = jsonData ? { ...event, properties: { ...properties, data: data.contentSchema } } : item;
      streams.set(name, { info: { format: "sse", jsonData }, schema });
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
  for (const [status, raw] of Object.entries(asRecord(operation.responses) ?? {})) {
    const response = asRecord(resolve(raw, asRecord(shared.components.responses) ?? {}, "responses"));
    const content = asRecord(response?.content) ?? {};
    const items = streamItems(content, shared);
    if (items.size) {
      streams[status] = Object.fromEntries([...items].map(([name, { info }]) => [name, info]));
    }
    if (status.startsWith("2") || status === "default") {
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
