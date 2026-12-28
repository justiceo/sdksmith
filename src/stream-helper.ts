// Only emitted when an operation has a sequential response.
export const clientStreamCode = String.raw`
type ClientStream = { format: string; jsonData?: boolean | readonly string[]; itemSchema?: z.ZodType };
function clientStreamFor(operation: ClientOperationShape, status: number, contentType: string): ClientStream | false | undefined {
  const key = clientStatusKeys(status).find(k => operation.responses?.[k] !== undefined || operation.statuses?.includes(k));
  if (!key) return undefined;
  const response = operation.responses?.[key] as { streams?: Record<string,ClientStream>; content?: Record<string,unknown> } | undefined;
  const streams = response?.streams ?? operation.streams?.[key];
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (!streams) return undefined;
  const match = Object.entries(streams).find(([name]) => name.split(";")[0]!.trim().toLowerCase() === type)?.[1];
  if (match) return match;
  // A stream-only response must not fall through to the buffered JSON/text path.
  if (response && !response.content?.["application/json"]) return false;
  return undefined;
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

async function* clientStreamItems(body: ReadableStream<Uint8Array> | null, stream: ClientStream): AsyncGenerator<unknown> {
  if (!body) return;
  const parse = (value: unknown) => stream.itemSchema ? stream.itemSchema.parse(value) : value;
  let event: Record<string, unknown> = {};
  let data: string[] = [];
  let sequence: string | undefined;
  for await (const line of clientStreamLines(body)) {
    if (stream.format === "sse") {
      if (!line) {
        if (data.length) {
          const payload = data.join("\n");
          const json = stream.jsonData === true || (stream.jsonData && stream.jsonData.includes(String(event.event)));
          event.data = json ? JSON.parse(payload) : payload;
          yield parse(event);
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
    } else if (stream.format === "sequence") {
      // RS starts each record. The JSON text may span lines, so LF ends it only when parsing succeeds.
      const chunks = line.split("\x1e");
      for (const [index, chunk] of chunks.entries()) {
        if (index > 0) {
          if (sequence?.trim()) yield parse(JSON.parse(sequence));
          sequence = "";
        }
        if (sequence !== undefined) sequence += chunk;
        else if (chunk.trim()) throw new SyntaxError("Expected a JSON sequence record separator.");
      }
      if (sequence !== undefined) {
        let item: unknown;
        try { item = JSON.parse(sequence); }
        catch { sequence += "\n"; continue; }
        yield parse(item);
        sequence = undefined;
      }
    } else if (line.trim()) {
      yield parse(JSON.parse(line));
    }
  }
  if (sequence !== undefined) yield parse(JSON.parse(sequence));
}
`;

export const serverStreamCode = String.raw`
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
    const json = stream.jsonData === true || (stream.jsonData && stream.jsonData.includes(String(event.event)));
    const data = json ? JSON.stringify(event.data) : String(event.data);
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
