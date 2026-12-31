import type { NameMaps, ResolvedOptions } from "./core.js";
import type { OperationEntry } from "./operations.js";
export interface ClientFunction {
    name: string;
    entry: OperationEntry;
}
interface IndexContext {
    document?: Record<string, unknown>;
    names: NameMaps;
    options: ResolvedOptions;
}
/**
 * api/client.md: every function of the client on one line (its input, what it requests, what it returns), for a
 * coding agent that is to call the API. Each is listed as the method of `createClient(config)` it is. `modules` are
 * the import paths of the client and of the schemas' types.
 */
export declare function clientIndex(functions: ClientFunction[], context: IndexContext, modules: {
    client: string;
    schema: string;
}): string;
export {};
