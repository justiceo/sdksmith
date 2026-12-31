import { setTimeout as sleep } from "node:timers/promises";
/** Lets `rps` callers through per second; the rest wait for a later second, in order. */
export class RateLimiter {
    rps;
    windowStart = 0;
    used = 0;
    constructor(rps = Number.POSITIVE_INFINITY) {
        this.rps = rps;
    }
    async acquire(signal) {
        if (!Number.isFinite(this.rps)) {
            return;
        }
        const now = Date.now();
        const elapsed = Math.floor((now - this.windowStart) / 1000);
        this.used = Math.max(0, this.used - elapsed * this.rps);
        this.windowStart = this.used === 0 ? now : this.windowStart + elapsed * 1000;
        const wait = this.windowStart + Math.floor(this.used / this.rps) * 1000 - now;
        this.used += 1;
        if (wait > 0) {
            await sleep(wait, undefined, { signal });
        }
    }
}
