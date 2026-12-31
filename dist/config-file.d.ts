import { type SdksmithConfig } from "./config.js";
export interface LoadedConfig {
    config: SdksmithConfig;
    /** Absolute path of the file. */
    path: string;
    /** The directory the config's paths are relative to. */
    directory: string;
}
/** Loads the config file named, or else the `sdksmith.config.*` in `directory`; undefined when there is none. */
export declare function loadConfigFile(explicit: string | undefined, directory: string): Promise<LoadedConfig | undefined>;
/** A path in the config file is relative to that file; it is shown (in lint output, say) relative to where sdksmith runs. */
export declare function configPath(directory: string, path: string | undefined): string | undefined;
