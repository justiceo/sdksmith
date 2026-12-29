import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { asRecord } from "../emit.js";
import type { TestCase, TestSuite } from "./types.js";

const suiteKeys = ["setup", "tests", "teardown"];
const defaultPattern = "\\.spectest\\.(?:[cm]?[jt]s|json|ya?ml)$";

/** The suite files under a folder, by path. */
export async function findSuites(testDir: string, filePattern = defaultPattern): Promise<string[]> {
  if (!existsSync(testDir)) {
    throw new Error(`There is no folder ${testDir} to find suites in.`);
  }
  const pattern = new RegExp(filePattern);
  const names = await readdir(testDir, { recursive: true });
  return names
    .filter((name) => pattern.test(name) && !name.split(path.sep).includes("node_modules"))
    .map((name) => path.join(testDir, name))
    .sort();
}

/** Finds the suite a user names: by path, by path under the test folder, or by its bare name anywhere in it. */
export async function resolveSuite(name: string, testDir: string): Promise<string> {
  const direct = [path.resolve(name), path.resolve(testDir, name)].find((file) => existsSync(file));
  if (direct) {
    return direct;
  }
  const matches = (existsSync(testDir) ? await findSuites(testDir) : []).filter((file) => path.basename(file) === name);
  if (matches.length === 1) {
    return matches[0]!;
  }
  throw new Error(
    matches.length === 0
      ? `No suite file "${name}" here or in ${testDir}.`
      : `"${name}" could be any of: ${matches.join(", ")}.`,
  );
}

/** Reads a suite: a list of cases, or an object with `tests`, `setup` and `teardown`. */
export async function loadSuite(file: string): Promise<TestSuite & { name: string }> {
  const name = path.relative(process.cwd(), file);
  let exported: unknown;
  if (/\.(?:json|ya?ml)$/.test(file)) {
    exported = parse(await readFile(file, "utf8"));
  } else {
    const loaded = (await import(pathToFileURL(file).href)) as { default?: unknown };
    exported = loaded.default ?? loaded;
  }
  if (Array.isArray(exported)) {
    return { name, tests: exported as TestCase[] };
  }
  const suite = asRecord(exported);
  if (!suite || ![suite.tests, suite.setup, suite.teardown].some(Array.isArray)) {
    throw new Error(`${name} must export a list of test cases, or an object with "tests".`);
  }
  for (const key of Object.keys(suite)) {
    const known = suiteKeys.find((item) => item === key.toLowerCase());
    if (known && (known !== key || !Array.isArray(suite[key]))) {
      throw new Error(`${name} has "${key}", which must be "${known}" and a list of test cases.`);
    }
  }
  return {
    ...suite,
    name: typeof suite.name === "string" ? suite.name : name,
    tests: (suite.tests ?? []) as TestCase[],
  };
}
