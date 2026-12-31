/** Patches `fetch`, `http`, `https` and `XMLHttpRequest` in this process, once applied. */
export declare function createInterceptor(name: string): Promise<import("@mswjs/interceptors").BatchInterceptor<(import("@mswjs/interceptors/ClientRequest").ClientRequestInterceptor | import("@mswjs/interceptors/XMLHttpRequest").XMLHttpRequestInterceptor | import("@mswjs/interceptors/fetch").FetchInterceptor)[], import("@mswjs/interceptors").HttpRequestEventMap>>;
/** Rejects with how to install the interceptors when they are missing. */
export declare function importInterceptors(): Promise<[typeof import("@mswjs/interceptors"), typeof import("@mswjs/interceptors/ClientRequest"), typeof import("@mswjs/interceptors/XMLHttpRequest"), typeof import("@mswjs/interceptors/fetch")]>;
