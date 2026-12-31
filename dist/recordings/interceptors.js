/** Patches `fetch`, `http`, `https` and `XMLHttpRequest` in this process, once applied. */
export async function createInterceptor(name) {
    const [{ BatchInterceptor }, { ClientRequestInterceptor }, { XMLHttpRequestInterceptor }, { FetchInterceptor }] = await importInterceptors();
    return new BatchInterceptor({
        name,
        interceptors: [new ClientRequestInterceptor(), new XMLHttpRequestInterceptor(), new FetchInterceptor()],
    });
}
/** Rejects with how to install the interceptors when they are missing. */
export async function importInterceptors() {
    try {
        return await Promise.all([
            import("@mswjs/interceptors"),
            import("@mswjs/interceptors/ClientRequest"),
            import("@mswjs/interceptors/XMLHttpRequest"),
            import("@mswjs/interceptors/fetch"),
        ]);
    }
    catch (error) {
        throw new Error(`Intercepting a program's HTTP requests needs @mswjs/interceptors (npm install -D @mswjs/interceptors): ${error.message}`, { cause: error });
    }
}
