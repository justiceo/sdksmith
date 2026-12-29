import { asRecord } from "../emit.js";
import { jsonEqual } from "../json.js";
import { mediaTypeOf } from "./http.js";
import type { PlannedCase } from "./plan.js";
import { isSafeParser, type SchemaIssue, type SchemaValidator, safeParseIssues } from "./schema.js";
import type { ExpectedResponse, ReceivedResponse, SafeParser } from "./types.js";

const maximumIssues = 10;

/** What is wrong with a response, or nothing. */
export function responseProblems(
  planned: PlannedCase,
  response: ReceivedResponse,
  validator: SchemaValidator,
): string[] {
  const expected = planned.test.response ?? {};
  const problems = [...statusProblems(expected, response), ...headerProblems(expected, response)];
  const isBodiless =
    planned.test.request?.method?.toUpperCase() === "HEAD" || response.status === 204 || response.status === 304;
  if (statusProblems(expected, response).length > 0 || (isBodiless && planned.generated)) {
    // The body of another status has another schema, and would only add noise.
    return problems;
  }
  return [...problems, ...jsonProblems(expected.json, response.data), ...bodyProblems(planned, response, validator)];
}

function statusProblems({ status = "2XX" }: ExpectedResponse, response: ReceivedResponse): string[] {
  const matches = /^\dXX$/i.test(String(status))
    ? String(response.status)[0] === String(status)[0]
    : response.status === Number(status);
  if (matches) {
    return [];
  }
  const detail = asRecord(response.data)?.message ?? asRecord(response.data)?.error;
  return [`expected status ${status}, got ${response.status}${typeof detail === "string" ? ` (${detail})` : ""}`];
}

function headerProblems({ headers = {} }: ExpectedResponse, response: ReceivedResponse): string[] {
  return Object.entries(headers).flatMap(([name, expected]) => {
    const actual = response.headers.get(name);
    if (expected === true ? actual !== null : expected === false ? actual === null : actual === expected) {
      return [];
    }
    const wanted = expected === true ? "to be present" : expected === false ? "to be absent" : `"${expected}"`;
    return [`expected header ${name} ${wanted}, got ${actual === null ? "none" : `"${actual}"`}`];
  });
}

function jsonProblems(expected: unknown, actual: unknown): string[] {
  if (expected === undefined) {
    return [];
  }
  const fields = asRecord(expected);
  if (!fields) {
    return jsonEqual(actual, expected) ? [] : [`expected body ${show(expected)}, got ${show(actual)}`];
  }
  const body = asRecord(actual);
  if (!body) {
    return [`expected a JSON object, got ${show(actual)}`];
  }
  return Object.entries(fields)
    .filter(([name, value]) => !jsonEqual(body[name], value))
    .map(([name, value]) => `expected ${name} to be ${show(value)}, got ${show(body[name])}`);
}

function bodyProblems(planned: PlannedCase, response: ReceivedResponse, validator: SchemaValidator): string[] {
  const { schema: expected } = planned.test.response ?? {};
  if (planned.validation === "none" || planned.validation === "example") {
    return [];
  }
  let schema = expected;
  if (planned.generated) {
    const content = asRecord(planned.generated.documented?.content) ?? {};
    const type = mediaTypeOf(response.headers) ?? "application/json";
    const media = matchMedia(content, type);
    if (media === undefined) {
      return [`Content-Type ${type} is not documented (${Object.keys(content).join(", ")})`];
    }
    schema = asRecord(content[media])?.schema;
    const generated = planned.operation && generatedSchema(planned, response.status, media);
    if (planned.operation && !generated) {
      return [
        `the generated operation has no schema for ${media} in a ${response.status} response: generate the code again, ` +
          "with that media type",
      ];
    }
    schema = generated ?? schema;
    if (schema === undefined) {
      return [];
    }
  }
  const issues = isSafeParser(schema)
    ? safeParseIssues(schema, response.data)
    : validator.issues(schema, response.data);
  return issues.length > maximumIssues
    ? [...issues.slice(0, maximumIssues).map(describeIssue), `and ${issues.length - maximumIssues} more`]
    : issues.map(describeIssue);
}

function generatedSchema({ operation }: PlannedCase, status: number, media: string): SafeParser | undefined {
  const responses = operation?.responses ?? {};
  const key = [String(status), `${Math.floor(status / 100)}XX`, "default"].find(
    (name) => responses[name] !== undefined,
  );
  const schema = asRecord(asRecord(responses[key ?? ""])?.content)?.[media];
  return isSafeParser(schema) ? schema : undefined;
}

/** The entry of a Content Object that covers a media type: itself, before a range. */
function matchMedia(content: Record<string, unknown>, type: string): string | undefined {
  const names = new Map(Object.keys(content).map((name) => [name.split(";")[0]!.trim().toLowerCase(), name]));
  return names.get(type) ?? names.get(`${type.split("/")[0]}/*`) ?? names.get("*/*");
}

function describeIssue({ path, message }: SchemaIssue): string {
  return `body${path}: ${message}`;
}

function show(value: unknown): string {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
