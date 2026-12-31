// Only emitted when an operation has a sequential response.
export const clientStreamCode = String.raw `
type ClientStream = { format: string; jsonData?: boolean | readonly string[]; buffered?: readonly string[]; itemSchema?: z.ZodType };
// Preserve the declared media key so validation uses the most specific matching schema.
function clientBufferedMedia(names: readonly string[], type: string): string | false {
  const [major, subtype] = type.split("/");
  if (!major || !subtype) return false;
  const candidates = [type];
  const suffix = subtype.lastIndexOf("+");
  if (suffix > 0) candidates.push(major + "/*" + subtype.slice(suffix));
  candidates.push(major + "/*", "*/*");
  for (const candidate of candidates) {
    const match = names.find(name => name.split(";")[0]!.trim().toLowerCase() === candidate);
    if (match) return match;
  }
  return false;
}

function clientStreamFor(operation: ClientOperationShape, status: number, contentType: string): ClientStream | string | false | undefined {
  const key = clientStatusKeys(status).find(k => operation.responses?.[k] !== undefined || operation.statuses?.includes(k));
  if (!key) return undefined;
  const response = operation.responses?.[key] as { streams?: Record<string,ClientStream>; content?: Record<string,unknown> } | undefined;
  const streams = response?.streams ?? operation.streams?.[key];
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (!streams) return undefined;
  const match = Object.entries(streams).find(([name]) => name.split(";")[0]!.trim().toLowerCase() === type)?.[1];
  if (match) return match;
  // A client without schemas carries the finite alternatives alongside the framing metadata.
  const buffered = response ? Object.keys(response.content ?? {}) : Object.values(streams)[0]?.buffered ?? [];
  return clientBufferedMedia(buffered, type);
}

// Preserve partial UTF-8 characters and CRLF split across chunks. Release the reader on errors and early return.
async function* clientStreamLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let afterCR = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      const text = decoder.decode(value, { stream: !done });
      let start = 0;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === "\r" || ch === "\n") {
          if (!(afterCR && ch === "\n")) yield pending + text.slice(start, i);
          pending = "";
          start = i + 1;
        }
        afterCR = ch === "\r";
      }
      pending += text.slice(start);
      if (done) break;
    }
    if (pending) yield pending;
  } finally {
    try { await reader.cancel(); } finally { reader.releaseLock(); }
  }
}

async function* clientEvents(lines: AsyncIterable<string>, stream: ClientStream) {
  let event: Record<string, unknown> = {};
  let data: string[] = [];
  for await (const line of lines) {
    if (!line) {
      if (data.length) {
        const payload = data.join("\n");
        if (Array.isArray(stream.jsonData) && !event.event) event.event = "message";
        const json = stream.jsonData === true || (stream.jsonData && stream.jsonData.includes(String(event.event || "message")));
        event.data = json ? JSON.parse(payload) : payload;
        yield event;
      }
      event = {};
      data = [];
      continue;
    }
    const colon = line.indexOf(":");
    const key = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (key === "data") data.push(value);
    else if (key === "event" || (key === "id" && !value.includes("\0"))) event[key] = value;
    else if (key === "retry" && /^\d+$/.test(value)) event.retry = Number(value);
  }
}

async function* clientSequence(lines: AsyncIterable<string>) {
  let sequence: string | undefined;
  for await (const line of lines) {
    // RS starts each record. The JSON text may span lines, so LF ends it only when parsing succeeds.
    const chunks = line.split("\x1e");
    for (const [index, chunk] of chunks.entries()) {
      if (index > 0) {
        if (sequence?.trim()) yield JSON.parse(sequence);
        sequence = "";
      }
      if (sequence !== undefined) sequence += chunk;
      else if (chunk.trim()) throw new SyntaxError("Expected a JSON sequence record separator.");
    }
    if (sequence !== undefined) {
      let item: unknown;
      try { item = JSON.parse(sequence); }
      catch { sequence += "\n"; continue; }
      yield item;
      sequence = undefined;
    }
  }
  if (sequence !== undefined) yield JSON.parse(sequence);
}

async function* clientStreamItems(body: ReadableStream<Uint8Array> | null, stream: ClientStream): AsyncGenerator<unknown> {
  if (!body) return;
  const parse = (value: unknown) => stream.itemSchema ? stream.itemSchema.parse(value) : value;
  const lines = clientStreamLines(body);
  if (stream.format === "lines") {
    for await (const line of lines) if (line.trim()) yield parse(JSON.parse(line));
    return;
  }
  const items = stream.format === "sse" ? clientEvents(lines, stream) : clientSequence(lines);
  for await (const item of items) yield parse(item);
}
`;
export const serverStreamCode = String.raw `
type ServerStream = { format: string; jsonData?: boolean | readonly string[]; itemSchema: z.ZodType };
function serverIsStream(body: unknown): body is AsyncIterable<unknown> {
  return !!body && typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function";
}
function serverFrame(stream: ServerStream, value: unknown): string {
  if (stream.format !== "sse") return (stream.format === "sequence" ? "\x1e" : "") + JSON.stringify(value) + "\n";
  const event = value as Record<string,unknown>;
  const lines: string[] = [];
  for (const key of ["event", "id", "retry"]) {
    if (event[key] === undefined) continue;
    const field = String(event[key]);
    if (/[\r\n\0]/.test(field)) throw new TypeError("Invalid SSE field.");
    lines.push(key + ": " + field);
  }
  if (event.data !== undefined) {
    const json = stream.jsonData === true || (stream.jsonData && stream.jsonData.includes(String(event.event || "message")));
    const data = json ? JSON.stringify(event.data) : event.data;
    if (typeof data !== "string") throw new TypeError("SSE data must be a string unless contentSchema declares JSON.");
    for (const line of data.split(/\r\n|\r|\n/)) lines.push("data: " + line);
  }
  return lines.join("\n") + "\n\n";
}

function serverStreamBody(source: AsyncIterable<unknown>, stream: ServerStream, validate: boolean, report?: (issues: z.core.$ZodIssue[]) => void): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await iterator.return?.();
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (closed) return;
        if (next.done) { closed = true; controller.close(); return; }
        let item = next.value;
        if (validate) {
          const parsed = stream.itemSchema.safeParse(item);
          if (parsed.success) item = parsed.data;
          else if (report) report(parsed.error.issues);
          else throw parsed.error;
        }
        controller.enqueue(encoder.encode(serverFrame(stream, item)));
      } catch (error) {
        controller.error(error);
        await close();
      }
    },
    cancel: close,
  }, { highWaterMark: 0 });
}
`;
