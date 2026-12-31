import { createInterceptor } from "../recordings/interceptors.js";
import { RateLimiter } from "./rate-limiter.js";
import { parseThrottleRules, throttleVariable } from "./throttle.js";
// Loaded into the server under test, before its own code: delays its outbound calls, and lets each through unchanged.
const rules = parseThrottleRules(process.env[throttleVariable] ?? "[]").map((rule) => ({
    ...rule,
    limiter: new RateLimiter(rule.rps),
}));
const interceptor = await createInterceptor("sdksmith-throttle-preload");
interceptor.on("request", async ({ request }) => {
    await rules.find((rule) => rule.matches(request.url))?.limiter.acquire();
});
interceptor.apply();
