import type { ConversionDiagnostic } from "../diagnostics.js";
export interface OverlayResult {
    /** A changed copy: the document that was given is as it was. */
    document: unknown;
    /** Actions that changed nothing. The specification allows them, but a path that selects nothing is often a mistake. */
    warnings: ConversionDiagnostic[];
}
/**
 * Applies an Overlay document (Overlay Specification 1.0 to 1.2) to an OpenAPI document: each action in turn updates,
 * copies or removes what its JSONPath selects. `label` names the overlay in errors and warnings, as its file does.
 * `extends` is not read: the overlay is applied to the document it is given.
 */
export declare function applyOverlay(document: unknown, overlay: unknown, label?: string): Promise<OverlayResult>;
