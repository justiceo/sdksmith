import http from "node:http";
import type { AddressInfo } from "node:net";

/** Listens on a free port of this machine, and returns its URL. */
export async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** A URL that nothing listens on. */
export async function freeUrl(): Promise<string> {
  const probe = http.createServer();
  const url = await listen(probe);
  await close(probe);
  return url;
}
