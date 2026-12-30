import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertOpenApiToZod, type ConvertOpenApiToZodOptions } from "../src/index.js";

/** Load a fresh module, with real relative imports for multi-file cases. */
export async function generated(document: unknown, options: ConvertOpenApiToZodOptions = {}, file?: string) {
  const dir = await mkdtemp(join(process.cwd(), ".generated-test-"));
  try {
    const { outputs, diagnostics } = convertOpenApiToZod(document, { outputMode: "singleFile", ...options });
    const errors = diagnostics.filter((d) => d.level === "error");
    if (errors.length) {
      throw new Error(JSON.stringify(errors));
    }
    for (const output of outputs) {
      const path = join(dir, output.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, output.contents);
    }
    return await import(pathToFileURL(join(dir, file ?? outputs[0]!.path)).href);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Compile generated code and a small consumer that exercises the public types. */
export async function compileGenerated(document: unknown, options: ConvertOpenApiToZodOptions, usage: string) {
  const dir = await mkdtemp(join(process.cwd(), ".generated-usage-"));
  try {
    const { outputs } = convertOpenApiToZod(document, options);
    for (const output of [...outputs, { path: "usage.ts", contents: usage }]) {
      const path = join(dir, output.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, output.contents);
    }
    const proc = Bun.spawn(
      [
        "node_modules/.bin/tsc",
        "--strict",
        "--skipLibCheck",
        "--noEmit",
        "--target",
        "ES2022",
        "--module",
        "ESNext",
        "--moduleResolution",
        "bundler",
        join(dir, "usage.ts"),
        ...outputs.filter((o) => o.path.endsWith(".ts")).map((o) => join(dir, o.path)),
      ],
      { stdout: "pipe" },
    );
    const message = await new Response(proc.stdout).text();
    if (await proc.exited) {
      throw new Error(message);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
