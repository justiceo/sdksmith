import type { Plan } from "./plan.js";
/**
 * Writes the cases made from the document as a suite to edit. Auth, hooks and links stay by name, so it holds no
 * credentials. A file that is already there, and may have been edited, is not replaced.
 */
export declare function writeSuites(plan: Plan, directory: string): Promise<string>;
