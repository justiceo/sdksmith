/** Lets `rps` callers through per second; the rest wait for a later second, in order. */
export declare class RateLimiter {
    private readonly rps;
    private windowStart;
    private used;
    constructor(rps?: number);
    acquire(signal?: AbortSignal): Promise<void>;
}
