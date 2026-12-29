import { randomUUID } from "node:crypto";
import { asRecord, unescapePointer } from "../emit.js";
import { resolvePointer } from "../json.js";
import { wireValue } from "./serialize.js";
import type { GeneratorName, OutgoingRequest, TestLink, TestResult, TestState } from "./types.js";

export const generators: Record<GeneratorName, () => string> = {
  uuid: () => randomUUID(),
  timestamp: () => String(Date.now()),
  shortId: () => randomUUID().slice(0, 8),
};

const placeholder = /\{\{(uuid|timestamp|shortId)\}\}/g;

export function hasPlaceholder(value: unknown): boolean {
  return JSON.stringify(value ?? null).search(placeholder) >= 0;
}

/** A copy in which each `{{uuid}}`, `{{timestamp}}` and `{{shortId}}` is a fresh value. */
export function resolvePlaceholders<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(placeholder, (_match, name: GeneratorName) => generators[name]()) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolvePlaceholders(item)) as T;
  }
  const object = asRecord(value);
  return object
    ? (Object.fromEntries(Object.entries(object).map(([key, item]) => [key, resolvePlaceholders(item)])) as T)
    : value;
}

/** Sets a value inside an object, making the objects on the way to it. */
export function setPath(target: Record<string, unknown>, path: string[], value: unknown): void {
  let current = target;
  for (const key of path.slice(0, -1)) {
    if (typeof current[key] !== "object" || current[key] === null) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  current[path.at(-1)!] = value;
}

const expressionPattern =
  /^\$(?:(url|method|statusCode)|(response|request)\.body(?:#(\/.*)?)?|(response|request)\.header\.(.+)|request\.query\.(.+)|(generated|state)\.(.+))$/;

function isExpression(text: string): boolean {
  return /^\$[a-z]/i.test(text);
}

/** Whether a link's value is a constant or an expression the runner can evaluate. */
export function isSupportedLinkValue(value: unknown): boolean {
  if (typeof value !== "string") {
    return true;
  }
  if (isExpression(value)) {
    return expressionPattern.test(value);
  }
  return [...value.matchAll(/\{(\$[^}]+)\}/g)].every(([, expression]) => expressionPattern.test(expression!));
}

export function linkValue(value: unknown, source: TestResult | undefined, state: TestState): unknown {
  if (typeof value !== "string") {
    return value;
  }
  if (isExpression(value)) {
    return evaluate(value, source, state);
  }
  return value.replace(/\{(\$[^}]+)\}/g, (_match, expression: string) =>
    wireValue(evaluate(expression, source, state)),
  );
}

function evaluate(expression: string, source: TestResult | undefined, state: TestState): unknown {
  const match = expressionPattern.exec(expression);
  if (!match) {
    throw new Error(`unsupported link expression '${expression}'`);
  }
  const [, whole, bodyOwner, pointer, headerOwner, header, query, store, key] = match;
  let value: unknown;
  if (whole) {
    value = { url: source?.request?.url, method: source?.request?.method, statusCode: source?.response?.status }[whole];
  } else if (bodyOwner) {
    const body = bodyOwner === "response" ? source?.response?.data : source?.request?.data;
    value = resolvePointer(body, `#${pointer ?? ""}`);
  } else if (headerOwner) {
    const headers = (headerOwner === "response" ? source?.response : source?.request)?.headers ?? {};
    value = Object.entries(headers).find(([name]) => name.toLowerCase() === header!.toLowerCase())?.[1];
  } else if (query) {
    value = new URLSearchParams(source?.request?.url.split("?")[1]).get(query) ?? undefined;
  } else {
    value = store === "state" ? state[key!] : source?.generatedValues?.[key!];
  }
  if (value === undefined) {
    throw new Error(`link expression '${expression}' has no value in the result of '${source?.operationId}'`);
  }
  return value;
}

export function addCookie(headers: Record<string, string>, cookie: string): void {
  const name = Object.keys(headers).find((key) => key.toLowerCase() === "cookie") ?? "Cookie";
  headers[name] = headers[name] ? `${headers[name]}; ${cookie}` : cookie;
}

export function setQuery(url: string, name: string, value: string): string {
  const [base, query] = url.split("?");
  const parameters = new URLSearchParams(query);
  parameters.set(name, value);
  return `${base}?${parameters}`;
}

/** Fills one part of a request. The body is replaced, never changed in place: it may be the case's own. */
export function applyLink(request: OutgoingRequest, link: TestLink, value: unknown): void {
  const name = link.name ?? "";
  switch (link.in) {
    case "path":
      request.url = request.url.replaceAll(`{${name}}`, () => encodeURIComponent(wireValue(value)));
      return;
    case "query":
      request.url = setQuery(request.url, name, wireValue(value));
      return;
    case "header":
      request.headers[name] = wireValue(value);
      return;
    case "cookie":
      addCookie(request.headers, `${name}=${encodeURIComponent(wireValue(value))}`);
      return;
    case "body":
      if (link.target) {
        const body = structuredClone(asRecord(request.data) ?? {});
        setPath(body, link.target.replace(/^#?\//, "").split("/").map(unescapePointer), value);
        request.data = body;
      } else {
        request.data = value;
      }
      return;
    default:
      link.in satisfies never;
  }
}
