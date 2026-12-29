import { getSchemas, openApiDialect } from "../core.js";
import type { ConversionDiagnostic } from "../diagnostics.js";
import { asRecord } from "../emit.js";
import { schemaExample } from "../examples.js";
import { pointerTo } from "../json.js";
import { readExtension } from "./extension.js";
import { type Mutation, mutateBody, mutateParameter } from "./mutations.js";
import { type ApiDocument, type ApiOperation, dereference, type Found } from "./operations.js";
import { hasPlaceholder, isSupportedLinkValue, resolvePlaceholders } from "./runtime-values.js";
import { SchemaValidator } from "./schema.js";
import { type SerializedParameters, serializeParameter, withQuery } from "./serialize.js";
import type { ExpectedResponse, StatusRange, TestCase, TestConfig, TestLink } from "./types.js";

type ObjectMap = Record<string, unknown>;

/** A case made from the document, and what it was made from. */
export interface GeneratedCase {
  test: TestCase & { operationId: string };
  operation: ApiOperation;
  /** The Response Object its response must match. */
  documented?: ObjectMap;
  negative: boolean;
  /** Why it cannot run, although nobody asked to skip it. */
  problem?: string;
}

/** What differs between the cases of one operation. */
interface Variant {
  /** The name of the example. */
  key?: string;
  /** Replaces the example body, or the value of one parameter. */
  mutation?: Mutation & { parameter?: ObjectMap };
}

type Extension = ReturnType<typeof readExtension>;

interface Media {
  type: string;
  media: ObjectMap;
}

const negativePrefix = "__negative-";
const statusPattern = /^([1-5])(\d\d|XX)$/i;

export class CaseBuilder {
  readonly validator: SchemaValidator;
  private readonly root: ObjectMap;
  private readonly operations: ApiOperation[];
  private readonly config: TestConfig;
  private readonly diagnostics: ConversionDiagnostic[];
  private readonly links: DocumentLink[];
  private readonly keys: Map<ApiOperation, string[]>;

  constructor(document: ApiDocument, config: TestConfig, diagnostics: ConversionDiagnostic[]) {
    this.root = document.root;
    this.operations = document.operations;
    this.config = config;
    this.diagnostics = diagnostics;
    this.validator = new SchemaValidator(getSchemas(document.root), openApiDialect(document.root.openapi));
    this.links = document.operations.flatMap((operation) => this.linksOf(operation));
    this.keys = new Map(document.operations.map((operation) => [operation, exampleKeys(operation)]));
  }

  /** One case for each distinctly named example of an operation, or a single one. */
  cases(operation: ApiOperation): GeneratedCase[] {
    const extension = readExtension(operation.operation);
    const keys = this.keys.get(operation) ?? [];
    const variants: Variant[] = keys.length > 0 ? keys.map((key) => ({ key })) : [{}];
    const positive = variants.map((variant) => this.build(operation, extension, variant));
    return [...positive, ...this.negativeCases(operation, extension, positive)];
  }

  private build(operation: ApiOperation, base: Extension, variant: Variant): GeneratedCase {
    const { key, mutation } = variant;
    const { summary, operationId } = operation.operation;
    const suffix = mutation ? `${negativePrefix}${mutation.key}` : key;
    const title = String(summary || operationId || `${operation.method} ${operation.path}`);
    const extension = { ...base, ...this.exampleExtension(operation, key), ...(mutation && { status: base.status }) };
    const test: GeneratedCase["test"] = {
      name: suffix === undefined ? title : `${title} — ${suffix}`,
      operationId: suffix === undefined ? operation.id : `${operation.id}+${suffix}`,
      endpoint: operation.path,
      tags: [...new Set([...operation.tags, "openapi", ...(extension.tags ?? []), ...(mutation ? ["negative"] : [])])],
    };
    if (extension.phase) {
      test.phase = extension.phase;
    }
    const result: GeneratedCase = { test, operation, negative: mutation !== undefined };
    if (extension.skip) {
      return { ...result, test: { ...test, skip: true, skipReason: extension.skipReason ?? "skipped via x-spectest" } };
    }
    const problem = operation.problem ?? extension.problem;
    return { ...result, ...(problem ? { problem } : this.fill(test, operation, extension, variant)) };
  }

  private fill(
    test: GeneratedCase["test"],
    operation: ApiOperation,
    extension: Extension,
    { key, mutation }: Variant,
  ): Partial<Pick<GeneratedCase, "test" | "documented" | "problem">> {
    const links: TestLink[] = [];
    const request: SerializedParameters = { path: operation.path, query: [], headers: {}, cookies: [] };
    for (const parameter of operation.parameters) {
      const isMutated = mutation?.parameter === parameter;
      const { value, problem } = isMutated
        ? { value: mutation.value }
        : this.parameterValue(operation, parameter, key, links);
      const unusable = problem ?? (value === undefined ? undefined : serializeParameter(parameter, value, request));
      if (unusable) {
        return { problem: unusable };
      }
    }
    const missing = [...request.path.matchAll(/\{([^}]+)\}/g)].find(
      ([, name]) => !links.some((link) => link.in === "path" && link.name === name),
    );
    if (missing) {
      return { problem: `no example for required path parameter '${missing[1]}'` };
    }
    if (request.cookies.length > 0) {
      request.headers.Cookie = request.cookies.join("; ");
    }
    const { value: body, problem } =
      mutation && !mutation.parameter ? { value: mutation.value } : this.bodyValue(operation, key, links);
    if (problem) {
      return { problem };
    }
    const bodyMedia = chooseMedia(operation.requestBody?.content);
    if (body !== undefined && bodyMedia && bodyMedia.type !== "application/json") {
      request.headers["Content-Type"] = bodyMedia.type;
    }
    const expectation = this.expectation(operation, extension.status, key);
    if (!expectation.value) {
      return { problem: expectation.problem };
    }
    const { documented, response } = expectation.value;
    if (Object.values(asRecord(documented.content) ?? {}).some((media) => asRecord(media)?.itemSchema !== undefined)) {
      request.headers.Accept ??= "application/json";
    }
    const dependsOn = [...new Set([...(extension.dependsOn ?? []), ...links.map((link) => link.from)])];
    const { generate, beforeSend, postTest, captureFromLogs } = extension;
    const { value: auth, problem: authProblem } = this.authOf(operation, extension.security);
    const { value: prefix = "", problem: prefixProblem } = this.serverPrefix(operation);
    if (authProblem || prefixProblem) {
      return { problem: authProblem ?? prefixProblem };
    }
    return {
      documented,
      test: {
        ...test,
        endpoint: withQuery(prefix + request.path, request.query),
        request: { method: operation.method, headers: request.headers, ...(body !== undefined && { body }) },
        response,
        ...(dependsOn.length > 0 && { dependsOn }),
        ...(links.length > 0 && { links }),
        ...(auth && { auth }),
        ...(captureFromLogs && { captureFromLogs }),
        ...(beforeSend && { beforeSend }),
        ...(postTest && { postTest }),
        ...((generate || hasPlaceholder([request, body])) && { generate: generate ?? {} }),
      },
    };
  }

  private exampleExtension(operation: ApiOperation, key: string | undefined): Extension {
    const extensions = exampleOwners(operation).map((owner) =>
      readExtension(key === undefined ? undefined : asRecord(owner.examples)?.[key]),
    );
    return Object.assign({}, ...extensions) as Extension;
  }

  private parameterValue(
    operation: ApiOperation,
    parameter: ObjectMap,
    key: string | undefined,
    links: TestLink[],
  ): Found<unknown> {
    const isRequired = parameter.required === true || parameter.in === "path";
    const [content] = Object.values(asRecord(parameter.content) ?? {});
    const media = asRecord(content);
    const own = this.exampleValue(parameter, key, false);
    const hasOwn = own.value !== undefined && own.value !== null;
    const found = own.problem || hasOwn ? own : media ? this.exampleValue(media, key, isRequired) : {};
    if (found.problem || found.value !== undefined || !isRequired) {
      return found;
    }
    const name = String(parameter.name);
    const location = parameter.in as TestLink["in"];
    const link = this.linksTo(operation).find(
      (item) => item.name !== undefined && (item.name === name || item.name === `${location}.${name}`),
    );
    if (link && location !== ("querystring" as string)) {
      links.push({ from: link.from, value: link.value, in: location, name });
      return {};
    }
    const value = this.synthesize(parameter.schema);
    return value === undefined ? { problem: `no example for required ${location} parameter '${name}'` } : { value };
  }

  private bodyValue(operation: ApiOperation, key: string | undefined, links: TestLink[]): Found<unknown> {
    const { requestBody } = operation;
    if (!requestBody) {
      return {};
    }
    const chosen = chooseMedia(requestBody.content);
    if (!chosen) {
      if (requestBody.required !== true) {
        return {};
      }
      const types = Object.keys(asRecord(requestBody.content) ?? {}).join(", ");
      return { problem: `request bodies of type ${types || "(none)"} are not supported` };
    }
    const bodyLinks = this.linksTo(operation).filter((link) => link.name === undefined);
    const example = this.exampleValue(chosen.media, key, false);
    if (example.problem) {
      return example;
    }
    let { value } = example;
    if (value === undefined && requestBody.required === true) {
      const whole = bodyLinks.find((link) => link.target === undefined);
      if (whole) {
        links.push({ from: whole.from, value: whole.value, in: "body" });
        return {};
      }
      value = this.synthesize(chosen.media.schema);
      if (value === undefined) {
        return { problem: "no example for the required request body" };
      }
    }
    if (value !== undefined) {
      for (const { from, target, value: linked } of bodyLinks.filter((link) => link.target !== undefined)) {
        links.push({ from, value: linked, in: "body", target });
      }
    }
    return { value };
  }

  /** The example named `key`, else the first one, else what the schema gives. */
  private exampleValue(owner: ObjectMap, key: string | undefined, synthesize: boolean): Found<unknown> {
    const examples = asRecord(owner.examples) ?? {};
    const named = key !== undefined && Object.hasOwn(examples, key) ? this.namedValue(examples[key]) : {};
    if (named.problem || named.value !== undefined) {
      return named;
    }
    if (owner.example !== undefined) {
      return { value: owner.example };
    }
    const first = this.namedValue(Object.values(examples)[0]);
    if (first.problem) {
      return first;
    }
    const schema = this.validator.resolve(owner.schema);
    const [schemaValue] = Array.isArray(schema?.examples) ? schema.examples : [];
    const value = first.value ?? schema?.example ?? schemaValue ?? schema?.default ?? schema?.const;
    return { value: value ?? (synthesize ? this.synthesize(owner.schema) : undefined) };
  }

  private namedValue(example: unknown): Found<unknown> {
    const { value: object, problem } = dereference(this.root, example);
    if (problem) {
      return { problem };
    }
    if (!object) {
      return { value: example };
    }
    if (object.externalValue !== undefined) {
      return { problem: `external example '${String(object.externalValue)}' is not supported` };
    }
    return { value: object.dataValue ?? object.value ?? object.serializedValue };
  }

  private synthesize(schema: unknown): unknown {
    if (!this.config.synthesizeExamples || schema === undefined) {
      return undefined;
    }
    const value = schemaExample(schema, { schemas: getSchemas(this.root) });
    let isValid = false;
    try {
      isValid = this.validator.issues(schema, value).length === 0;
    } catch {
      // An invalid schema is reported when a response is checked against it; here it only means no example.
    }
    return isValid ? value : undefined;
  }

  private expectation(
    operation: ApiOperation,
    forced: number | undefined,
    key: string | undefined,
  ): Found<{ documented: ObjectMap; response: ExpectedResponse }> {
    const { responses } = operation;
    const statusKey = chooseStatus(responses, forced, key);
    if (statusKey === undefined) {
      return {
        problem:
          forced === undefined ? "no usable response status" : `x-spectest.status ${forced} has no matching response`,
      };
    }
    const documented = responses[statusKey]!;
    const response: ExpectedResponse = {};
    if (forced !== undefined) {
      response.status = forced;
    } else if (statusPattern.test(statusKey)) {
      response.status = /^\d+$/.test(statusKey) ? Number(statusKey) : (statusKey.toUpperCase() as StatusRange);
    }
    const content = asRecord(documented.content) ?? {};
    const chosen = chooseMedia(content);
    if (!chosen && Object.values(content).some((media) => asRecord(media)?.itemSchema !== undefined)) {
      return { problem: "responses that are only a stream are not supported" };
    }
    if (chosen?.media.schema !== undefined) {
      const { problem, hasCelRules } = this.validator.inspect(chosen.media.schema);
      if (problem) {
        return { problem };
      }
      response.schema = chosen.media.schema;
      if (hasCelRules && !this.config.operations) {
        this.diagnostics.push({
          level: "warning",
          code: "testing.uncheckedRules",
          message: "x-validations rules are not checked without generated schemas: set test.operations.",
          path: pointerTo(operation.pointer, "responses", statusKey),
        });
      }
    } else if (chosen) {
      const { value, problem } = this.exampleValue(chosen.media, key, false);
      if (problem) {
        return { problem };
      }
      if (value !== undefined) {
        response.json = value;
      }
    }
    return { value: { documented, response } };
  }

  /** The auth hooks a request needs: those of the first security requirement that has them all. */
  private authOf(operation: ApiOperation, security: string | undefined): Found<Record<string, string>> {
    const requirements = operation.operation.security ?? this.root.security;
    if (security === "none" || !Array.isArray(requirements) || requirements.length === 0) {
      return {};
    }
    const variant = security ?? "valid";
    for (const requirement of requirements) {
      const schemes = Object.keys(asRecord(requirement) ?? {});
      if (schemes.length === 0) {
        return {};
      }
      if (schemes.every((scheme) => authHook(this.config, scheme, variant))) {
        return { value: Object.fromEntries(schemes.map((scheme) => [scheme, variant])) };
      }
    }
    const names = requirements
      .map((requirement) => Object.keys(asRecord(requirement) ?? {}).join(" and "))
      .join(" or ");
    return { problem: `no auth hook${security ? ` variant '${security}'` : ""} for ${names}` };
  }

  /** Where the selected server mounts the operation, or "" when that is unknown. */
  prefixOf(operation: ApiOperation): string {
    return this.serverPrefix(operation).value ?? "";
  }

  private serverPrefix({ operation }: ApiOperation): Found<string> {
    const { openapiServer } = this.config;
    const own = Array.isArray(operation.servers) ? operation.servers : undefined;
    const servers = (own ?? (Array.isArray(this.root.servers) ? this.root.servers : [])).map(asRecord);
    if (servers.length === 0) {
      return {};
    }
    if (openapiServer === undefined && servers.length > 1) {
      if (own) {
        return { problem: "the operation has several servers: choose one with test.openapiServer" };
      }
      return {};
    }
    const server =
      typeof openapiServer === "string"
        ? servers.find((item) => item?.url === openapiServer)
        : servers[openapiServer ?? 0];
    if (!server) {
      return { problem: `the document has no server '${openapiServer}'` };
    }
    const variables = asRecord(server.variables) ?? {};
    const url = String(server.url ?? "").replace(/\{([^}]+)\}/g, (match, name: string) =>
      String(asRecord(variables[name])?.default ?? match),
    );
    // The path of an absolute URL is only a guess at where the tested server mounts the API, unless it was chosen.
    if (openapiServer === undefined && /^[a-z][a-z\d+.-]*:\/\//i.test(url)) {
      return {};
    }
    try {
      return { value: decodeURI(new URL(url, "http://localhost/").pathname).replace(/\/$/, "") };
    } catch {
      return { problem: `the server URL '${url}' is not valid` };
    }
  }

  private linksOf(operation: ApiOperation): DocumentLink[] {
    return Object.values(operation.responses).flatMap((response) =>
      Object.values(asRecord(response.links) ?? {}).flatMap((raw) => {
        // A broken link cannot supply a value; the target then lacks an example, and is reported.
        const { value: link } = dereference(this.root, raw);
        const isTarget = (item: ApiOperation): boolean =>
          link?.operationId === undefined
            ? item.pointer === link?.operationRef
            : item.operation.operationId === link.operationId;
        const to = this.operations.find(isTarget);
        if (!link || !to) {
          return [];
        }
        const target = link["x-spectest-requestBodyTarget"];
        const values: DocumentLink[] = Object.entries(asRecord(link.parameters) ?? {}).map(([name, value]) => ({
          source: operation,
          to,
          name,
          value,
        }));
        if (link.requestBody !== undefined) {
          values.push({
            source: operation,
            to,
            value: link.requestBody,
            ...(typeof target === "string" && { target }),
          });
        }
        return values;
      }),
    );
  }

  /** The links into an operation that can be followed: their source must have a single case to take the value from. */
  private linksTo(operation: ApiOperation): (DocumentLink & { from: string })[] {
    return this.links.flatMap((link) => {
      const keys = this.keys.get(link.source) ?? [];
      if (link.to !== operation || keys.length > 1 || !isSupportedLinkValue(link.value)) {
        return [];
      }
      return [{ ...link, from: keys.length === 1 ? `${link.source.id}+${keys[0]}` : link.source.id }];
    });
  }

  /** Requests that break one constraint each, made from the first valid case. */
  private negativeCases(operation: ApiOperation, extension: Extension, positive: GeneratedCase[]): GeneratedCase[] {
    const { enabled, maxCasesPerOperation = 20, excludeTags = ["real-backend"] } = this.config.negativeTests ?? {};
    const { negative = {}, dependsOn = [] } = extension;
    const tags = [...operation.tags, ...(extension.tags ?? [])].map((tag) => tag.toLowerCase());
    const isLinked = this.links.some((link) => link.source === operation || link.to === operation);
    const status = negative.status ?? lowestClientError(operation.responses);
    const seedId = negative.seedExample && `${operation.id}+${negative.seedExample}`;
    const usable = positive.filter(({ problem, test }) => !problem && !test.skip);
    const seed = usable.find(({ test }) => test.operationId === seedId) ?? usable.find(expectsSuccess);
    if (
      !enabled ||
      negative.enabled === false ||
      status === undefined ||
      !seed ||
      isLinked ||
      dependsOn.length > 0 ||
      excludeTags.some((tag) => tags.includes(tag.toLowerCase()))
    ) {
      return [];
    }
    const key = seed.test.operationId.slice(operation.id.length + 1) || undefined;
    // A body field and a parameter may share a name, and so their keys.
    const mutations = new Map(this.mutations(operation, key, negative.fields).map((item) => [item.key, item]));
    return [...mutations.values()]
      .slice(0, maxCasesPerOperation)
      .map((mutation) => this.build(operation, { ...extension, status }, { key, mutation }));
  }

  private mutations(
    operation: ApiOperation,
    key: string | undefined,
    fields?: string[],
  ): Required<Variant>["mutation"][] {
    try {
      const schema = chooseMedia(operation.requestBody?.content)?.media.schema;
      const body = asRecord(this.bodyValue(operation, key, []).value);
      const isValidBody =
        schema !== undefined && body && this.validator.issues(schema, resolvePlaceholders(body)).length === 0;
      return [
        ...(isValidBody ? mutateBody(schema, body, this.validator, fields) : []),
        ...operation.parameters.flatMap((parameter) => {
          const name = String(parameter.name);
          const isEligible = parameter.in === "query" || parameter.in === "cookie";
          if (!isEligible || parameter.schema === undefined || (fields && !fields.includes(name))) {
            return [];
          }
          const { value: seed } = this.exampleValue(parameter, key, false);
          return seed === undefined
            ? []
            : mutateParameter(name, parameter.schema, seed, this.validator).map((item) => ({ ...item, parameter }));
        }),
      ];
    } catch (error) {
      this.diagnostics.push({
        level: "warning",
        code: "testing.noNegativeCases",
        message: `No negative cases: ${(error as Error).message}`,
        path: operation.pointer,
      });
      return [];
    }
  }
}

interface DocumentLink {
  source: ApiOperation;
  to: ApiOperation;
  /** The parameter it fills; the body when absent. */
  name?: string;
  value: unknown;
  target?: string;
}

/** The hook of a scheme's variant. A lone function is its `valid` one. */
export function authHook(config: Pick<TestConfig, "auth">, scheme: string, variant: string) {
  const entry = config.auth?.[scheme];
  return typeof entry === "function" ? (variant === "valid" ? entry : undefined) : entry?.[variant];
}

function isJsonMedia(type: string): boolean {
  return /^application\/(?:[^;]+\+)?json\s*(?:;|$)/i.test(type);
}

/** The media type a case uses: JSON when there is one, else a form. */
function chooseMedia(content: unknown): Media | undefined {
  const entries = Object.entries(asRecord(content) ?? {}).flatMap(([type, raw]) => {
    const media = asRecord(raw);
    return media && media.itemSchema === undefined ? [{ type, media }] : [];
  });
  return (
    entries.find(({ type }) => type === "application/json") ??
    entries.find(({ type }) => isJsonMedia(type)) ??
    entries.find(({ type }) => type === "application/x-www-form-urlencoded")
  );
}

/** The parts of an operation whose named examples make cases. */
function exampleOwners({ parameters, requestBody, responses }: ApiOperation): ObjectMap[] {
  const contents = [requestBody?.content, ...Object.values(responses).map((response) => response.content)];
  return [
    ...parameters,
    ...contents.flatMap((content) => {
      const chosen = chooseMedia(content);
      return chosen ? [chosen.media] : [];
    }),
  ];
}

function exampleKeys(operation: ApiOperation): string[] {
  return [...new Set(exampleOwners(operation).flatMap((owner) => Object.keys(asRecord(owner.examples) ?? {})))];
}

/** The forced status, else the error response with an example of that name, else the lowest success. */
function chooseStatus(
  responses: Record<string, ObjectMap>,
  forced: number | undefined,
  key: string | undefined,
): string | undefined {
  if (forced !== undefined) {
    return [String(forced), `${Math.floor(forced / 100)}XX`, `${Math.floor(forced / 100)}xx`, "default"].find(
      (status) => responses[status] !== undefined,
    );
  }
  const statuses = Object.keys(responses)
    .filter((status) => statusPattern.test(status))
    .sort();
  const named =
    key === undefined
      ? undefined
      : statuses.find((status) => {
          const examples = asRecord(chooseMedia(responses[status]!.content)?.media.examples);
          return !status.startsWith("2") && examples !== undefined && Object.hasOwn(examples, key);
        });
  return (
    named ??
    statuses.find((status) => status.startsWith("2")) ??
    (responses.default === undefined ? undefined : "default")
  );
}

function lowestClientError(responses: Record<string, ObjectMap>): number | undefined {
  const [status] = Object.keys(responses)
    .filter((key) => /^4\d\d$/.test(key))
    .sort();
  return status === undefined ? undefined : Number(status);
}

export function expectsSuccess({ test }: { test: TestCase }): boolean {
  return String(test.response?.status ?? "2XX").startsWith("2");
}
