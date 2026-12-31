import type { GeneratorName, OutgoingRequest, TestLink, TestResult, TestState } from "./types.js";
export declare const generators: Record<GeneratorName, () => string>;
export declare function hasPlaceholder(value: unknown): boolean;
/** A copy in which each `{{uuid}}`, `{{timestamp}}` and `{{shortId}}` is a fresh value. */
export declare function resolvePlaceholders<T>(value: T): T;
/** Sets a value inside an object, making the objects on the way to it. */
export declare function setPath(target: Record<string, unknown>, path: string[], value: unknown): void;
/** Whether a link's value is a constant or an expression the runner can evaluate. */
export declare function isSupportedLinkValue(value: unknown): boolean;
export declare function linkValue(value: unknown, source: TestResult | undefined, state: TestState): unknown;
export declare function addCookie(headers: Record<string, string>, cookie: string): void;
export declare function setQuery(url: string, name: string, value: string): string;
/** Fills one part of a request. The body is replaced, never changed in place: it may be the case's own. */
export declare function applyLink(request: OutgoingRequest, link: TestLink, value: unknown): void;
