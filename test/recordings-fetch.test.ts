import { expect, it, onTestFinished } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordedFetch, useHttpRecordings } from "../src/recordings/index.js";

/** Counts its requests, and echoes their bodies. */
async function startUpstream() {
  let count = 0;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
    }
    count += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ count, body, key: req.headers.authorization }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  onTestFinished(close);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close, count: () => count };
}

async function tempFile(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sdksmith-fetch-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, "cassette.json");
}

it("recordedFetch records in order, replays with the upstream off, and keeps meta", async () => {
  const upstream = await startUpstream();
  const file = await tempFile();
  const globalFetch = globalThis.fetch;
  const options = (key: string) => ({ file, recordingRedact: { values: { KEY: key } } });
  const init = (key: string) => ({ method: "POST", headers: { authorization: key }, body: JSON.stringify({ key }) });

  const recorder = await recordedFetch({
    ...options("live-key-1"),
    mode: "record",
    meta: { startedAt: 1000, seed: 7 },
  });
  const live = await recorder.fetch(upstream.url, init("live-key-1"));
  expect((await live.json()).key).toBe("live-key-1");
  await recorder.fetch(upstream.url, init("live-key-1"));
  await recorder.save();
  expect(globalThis.fetch).toBe(globalFetch);
  expect(await readFile(file, "utf8")).not.toMatch(/live-key-1/);
  await upstream.close();

  const player = await recordedFetch({ ...options("test-key-2"), mode: "replay", meta: { startedAt: 2000, seed: 8 } });
  expect(player.meta).toEqual({ startedAt: 1000, seed: 7 });
  const replies = [
    await player.fetch(upstream.url, init("test-key-2")),
    await player.fetch(new Request(upstream.url, init("test-key-2"))),
  ];
  expect(replies[0].url).toBe(upstream.url);
  expect(await Promise.all(replies.map(async (reply) => (await reply.json()).count))).toEqual([1, 2]);
  await expect(player.fetch(`${upstream.url}other`)).rejects.toThrow(/No HTTP recording matched GET/);
  await expect(player.fetch(upstream.url, { signal: AbortSignal.abort() })).rejects.toHaveProperty(
    "name",
    "AbortError",
  );
});

it("recordedFetch passes the caller's own arguments to the given fetch, streamed bodies included", async () => {
  const upstream = await startUpstream();
  const calls: unknown[] = [];
  const recorder = await recordedFetch({
    file: await tempFile(),
    mode: "record",
    fetch: (input, init) => {
      calls.push(input);
      return fetch(input, init);
    },
  });
  await recorder.fetch(upstream.url);
  const reply = await recorder.fetch(upstream.url, {
    method: "POST",
    body: new Blob(["streamed"]).stream(),
    duplex: "half",
  } as RequestInit);
  expect(calls).toEqual([upstream.url, upstream.url]);
  expect((await reply.json()).body).toBe("streamed");
});

for (const [kind, file] of [
  ["text", new Blob(["hello"])],
  ["binary", new Blob([new Uint8Array([0, 255, 128, 10])])],
] as const) {
  it(`recordedFetch replays a form with a ${kind} file, whose boundary differs each time`, async () => {
    const upstream = await startUpstream();
    const cassette = await tempFile();
    const form = (name: string) => {
      const body = new FormData();
      body.set("name", name);
      body.set("upload", file, "upload.bin");
      return { method: "POST", body };
    };
    const recorder = await recordedFetch({ file: cassette, mode: "record" });
    await recorder.fetch(upstream.url, form("ada"));
    await recorder.save();
    await upstream.close();

    const player = await recordedFetch({ file: cassette, mode: "replay" });
    expect((await (await player.fetch(upstream.url, form("ada"))).json()).count).toBe(1);
    await expect(player.fetch(upstream.url, form("grace"))).rejects.toThrow("No HTTP recording matched POST");
  });
}

it('recordedFetch in mode "off" only passes requests on', async () => {
  const upstream = await startUpstream();
  const file = await tempFile();
  const plain = await recordedFetch({ file, mode: "off", meta: { seed: 1 } });
  expect((await plain.fetch(upstream.url)).status).toBe(200);
  await plain.save();
  expect(plain.meta).toEqual({ seed: 1 });
  expect(existsSync(file)).toBe(false);
});

it("useHttpRecordings takes the same options", async () => {
  const upstream = await startUpstream();
  const file = await tempFile();
  const get = async (trace: string) =>
    (await (await fetch(upstream.url, { headers: { authorization: `key-${trace}`, "x-trace": trace } })).json()).count;
  const options = {
    file,
    recordingRedact: { fields: ["key"] },
    recordingIgnoreHeaders: ["x-trace"],
    recordingExhaustedBehavior: "fail",
  } as const;

  const recorder = await useHttpRecordings({ ...options, mode: "record" });
  try {
    await get("1");
    await get("2");
  } finally {
    await recorder.dispose();
  }
  expect(await readFile(file, "utf8")).not.toMatch(/key-1/);

  const player = await useHttpRecordings({ ...options, mode: "replay" });
  try {
    expect([await get("3"), await get("4")]).toEqual([1, 2]);
    await expect(get("5")).rejects.toThrow();
    expect(upstream.count()).toBe(2);
  } finally {
    await player.dispose();
  }
});

const hasBun = spawnSync("bun", ["--version"]).status === 0;

it("recordedFetch works in Bun", { skip: !hasBun && "bun is not installed" }, async () => {
  const file = await tempFile();
  const recordings = fileURLToPath(new URL("../src/recordings/index.ts", import.meta.url));
  const script = `
    import { recordedFetch } from ${JSON.stringify(recordings)};
    let n = 0;
    const server = Bun.serve({ port: 0, fetch: () => Response.json({ n: ++n }) });
    const url = server.url.href;
    const run = async (mode) => {
      const r = await recordedFetch({ file: ${JSON.stringify(file)}, mode, meta: { mode } });
      const out = [];
      for (let i = 0; i < 2; i += 1) out.push((await (await r.fetch(url, { method: 'POST', body: 'x' })).json()).n);
      await r.save();
      return [out, r.meta.mode];
    };
    const recorded = await run('record');
    server.stop(true);
    console.log(JSON.stringify([recorded, await run('replay')]));
  `;
  const output = execFileSync("bun", ["-e", script], { encoding: "utf8" });
  expect(JSON.parse(output)).toEqual([
    [[1, 2], "record"],
    [[1, 2], "record"],
  ]);
});
