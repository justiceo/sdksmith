import type { ConversionDiagnostic } from "./diagnostics.js";
export interface OpenApiSource {
    document: unknown;
    /** The file the value at a JSON pointer was read from: the input file, or for a directory the file that defined it. */
    fileOf(pointer: string): string | undefined;
    /** Overlay actions that changed nothing. */
    warnings: ConversionDiagnostic[];
}
export interface LoadOptions {
    /** Files to leave out of a directory input: a bundle written beside its own sources, say. */
    exclude?: string[];
    /** Overlay files to apply to the document, in this order. */
    overlays?: string[];
}
export declare function loadOpenApiDocument(path: string, options?: LoadOptions): Promise<unknown>;
/**
 * Reads a document from one file, or from every OpenAPI file directly inside a directory, joined, and applies the
 * overlays to it.
 */
export declare function loadOpenApiSource(path: string, options?: LoadOptions): Promise<OpenApiSource>;
/** Parses a document that did not come from a named file (standard input): JSON, else YAML. */
export declare function parseOpenApiText(contents: string, label: string): unknown;
