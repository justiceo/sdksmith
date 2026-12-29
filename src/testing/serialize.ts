import { asRecord } from "../emit.js";

type Parameter = Record<string, unknown>;

export interface SerializedParameters {
  /** The path template, with the parameters that have a value filled in. */
  path: string;
  /** `name=value` pairs, already encoded. */
  query: string[];
  headers: Record<string, string>;
  cookies: string[];
}

/** A value as it appears inside a URL or a header. */
export function wireValue(value: unknown): string {
  return typeof value === "string"
    ? value
    : value !== null && typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
}

function pair(name: string, value: string): string {
  return new URLSearchParams([[name, value]]).toString();
}

function entries(value: unknown): [string, string][] {
  return Object.entries(asRecord(value) ?? {}).map(([key, item]) => [key, wireValue(item)]);
}

const listSeparators: Record<string, string> = { form: ",", spaceDelimited: " ", pipeDelimited: "|" };

/** Adds one parameter to the request. Returns why not, for a style that is not supported. */
export function serializeParameter(
  parameter: Parameter,
  value: unknown,
  request: SerializedParameters,
): string | undefined {
  const name = String(parameter.name);
  const location = String(parameter.in);
  const isObject = asRecord(value) !== undefined;
  const isStructured = isObject || Array.isArray(value);
  const style = typeof parameter.style === "string" ? parameter.style : undefined;
  const unsupported = `unsupported parameter serialization for ${location} parameter '${name}'`;
  const json = parameter.content !== undefined ? JSON.stringify(value) : undefined;

  switch (location) {
    case "path": {
      if ((style ?? "simple") !== "simple") {
        return unsupported;
      }
      const text =
        json === undefined ? simple(value, parameter.explode === true, encodeURIComponent) : encodeURIComponent(json);
      request.path = request.path.replaceAll(`{${name}}`, () => text);
      return undefined;
    }
    case "header":
      if ((style ?? "simple") !== "simple") {
        return unsupported;
      }
      request.headers[name] = json ?? simple(value, parameter.explode === true, (text) => text);
      return undefined;
    case "cookie":
      if ((style ?? "form") !== "form" || (isStructured && json === undefined)) {
        return unsupported;
      }
      request.cookies.push(`${name}=${encodeURIComponent(json ?? wireValue(value))}`);
      return undefined;
    case "querystring": {
      const [media] = Object.keys(asRecord(parameter.content) ?? {});
      if (media === "application/json") {
        request.query.push(encodeURIComponent(JSON.stringify(value)));
      } else if (media === "application/x-www-form-urlencoded" && isObject) {
        request.query.push(...entries(value).map(([key, item]) => pair(key, item)));
      } else {
        return unsupported;
      }
      return undefined;
    }
    case "query": {
      const kind = style ?? "form";
      const explode = typeof parameter.explode === "boolean" ? parameter.explode : kind === "form";
      if (json !== undefined || (!isStructured && kind === "form")) {
        request.query.push(pair(name, json ?? wireValue(value)));
      } else if (kind === "deepObject" && isObject) {
        request.query.push(...entries(value).map(([key, item]) => pair(`${name}[${key}]`, item)));
      } else if (listSeparators[kind] === undefined || !isStructured) {
        return unsupported;
      } else if (explode) {
        request.query.push(
          ...(Array.isArray(value)
            ? value.map((item) => pair(name, wireValue(item)))
            : entries(value).map(([key, item]) => pair(key, item))),
        );
      } else {
        const items = Array.isArray(value) ? value.map(wireValue) : entries(value).flat();
        request.query.push(pair(name, items.join(listSeparators[kind])));
      }
      return undefined;
    }
    default:
      return unsupported;
  }
}

function simple(value: unknown, explode: boolean, encode: (text: string) => string): string {
  if (Array.isArray(value)) {
    return value.map((item) => encode(wireValue(item))).join(",");
  }
  if (asRecord(value)) {
    return entries(value)
      .map(([key, item]) => `${encode(key)}${explode ? "=" : ","}${encode(item)}`)
      .join(",");
  }
  return encode(wireValue(value));
}

export function withQuery(url: string, query: string[]): string {
  return query.length === 0 ? url : `${url}${url.includes("?") ? "&" : "?"}${query.join("&")}`;
}
