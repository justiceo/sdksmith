import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import { asRecord, unescapePointer } from "../emit.js";
import { visitSchemas } from "../references.js";
import { slug } from "./operations.js";
import type { Plan, PlannedCase } from "./plan.js";
import type { SchemaValidator } from "./schema.js";

const componentPrefix = "#/components/schemas/";

/**
 * Writes the cases made from the document as a suite to edit. Auth, hooks and links stay by name, so it holds no
 * credentials. A file that is already there, and may have been edited, is not replaced.
 */
export async function writeSuites(plan: Plan, directory: string): Promise<string> {
  const generated = plan.cases.filter((planned) => planned.generated);
  if (generated.length === 0) {
    throw new Error("There are no cases from an OpenAPI document to write.");
  }
  const name = generated[0]!.suiteName;
  const file = path.join(directory, `${slug(name) || "openapi"}.spectest.yaml`);
  const suite = { name, tests: generated.map((planned) => editableCase(planned, plan.validator)) };
  const contents = [
    "# Made by sdksmith test --write-suites. Yours to edit: it is not written again while it exists.",
    "# Set test.generateCases to false, or the document's own cases run as well.",
    stringify(suite, { lineWidth: 0, aliasDuplicateObjects: false }),
  ].join("\n");
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(file, contents, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as { code?: string }).code === "EEXIST") {
      throw new Error(`${file} already exists. Remove it to write it again.`, { cause: error });
    }
    throw error;
  }
  return file;
}

function editableCase({ test, skip, dependsOn, missing }: PlannedCase, validator: SchemaValidator): object {
  const { response, ...rest } = test;
  const needed = [...dependsOn, ...missing];
  return {
    ...rest,
    ...(needed.length > 0 && { dependsOn: needed }),
    ...(skip && { skip: true, skipReason: skip.reason }),
    ...(response && {
      response: {
        ...response,
        ...(response.schema !== undefined && { schema: withDefinitions(response.schema, validator) }),
      },
    }),
  };
}

/** A schema that stands alone: the components it refers to become its own definitions. */
function withDefinitions(schema: unknown, validator: SchemaValidator): unknown {
  const definitions: Record<string, unknown> = {};
  const localize = (value: unknown): unknown => {
    const document = { components: { schemas: { value: structuredClone(value) } } };
    visitSchemas(document, (item) => {
      if (typeof item.$ref !== "string" || !item.$ref.startsWith(componentPrefix)) {
        return;
      }
      const key = item.$ref.slice(componentPrefix.length);
      item.$ref = `#/$defs/${key}`;
      const name = unescapePointer(key);
      if (!Object.hasOwn(definitions, name)) {
        // Set before following it, for a schema that refers to itself.
        definitions[name] = {};
        definitions[name] = localize(validator.component(name));
      }
    });
    return document.components.schemas.value;
  };
  const local = localize(schema);
  return Object.keys(definitions).length > 0 ? { ...asRecord(local), $defs: definitions } : local;
}
