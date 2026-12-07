const baseUrl = process.env.SKY_BASE_URL || "http://127.0.0.1:3000";
const bounded = (value, fallback, maximum) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0
    ? Math.min(number, maximum)
    : fallback;
};
const total = bounded(process.env.LOAD_REQUESTS, 200, 1000);
const concurrency = bounded(process.env.LOAD_CONCURRENCY, 20, 50);
const paths = ["/api/health", "/api/readiness"];
let next = 0;
let failures = 0;
let completed = 0;
let rateLimited = 0;
let requestsSent = 0;
const statuses = {};
const started = performance.now();
const deadline = started + 90_000;

// A finite, read-only connectivity check, not a capacity or provider benchmark.
// Honor the real server's Retry-After rather than bypassing its security limiter.
async function worker() {
  while (true) {
    const index = next++;
    if (index >= total) return;
    const path = paths[index % paths.length];
    for (let attempt = 0; attempt < 3; attempt++) {
      if (performance.now() >= deadline) {
        failures++;
        break;
      }
      try {
        requestsSent++;
        const response = await fetch(`${baseUrl}${path}`, {
          signal: AbortSignal.timeout(8000),
        });
        statuses[response.status] = (statuses[response.status] || 0) + 1;
        await response.arrayBuffer();
        if (response.status === 429) {
          rateLimited++;
          const retryAfter = Number(response.headers.get("retry-after"));
          const waitMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter * 1000 + 100, 60_100)
              : 1000;
          if (attempt === 2 || performance.now() + waitMs >= deadline) {
            failures++;
            break;
          }
          if (rateLimited === 1)
            console.log(
              "Server throttled the burst; respecting Retry-After within the 90-second smoke budget."
            );
          await new Promise(resolve => setTimeout(resolve, waitMs));
          continue;
        }
        if (
          (path === "/api/health" && response.status === 200) ||
          (path === "/api/readiness" && [200, 503].includes(response.status))
        )
          completed++;
        else failures++;
      } catch {
        failures++;
      }
      break;
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
const elapsed = performance.now() - started;
console.log(
  JSON.stringify({
    baseUrl,
    total,
    concurrency,
    completed,
    failures,
    rateLimited,
    requestsSent,
    statuses,
    elapsedMs: Math.round(elapsed),
    requestsPerSecond: Math.round(requestsSent / (elapsed / 1000)),
    capacityCertified: false,
  })
);
if (failures || completed !== total) process.exit(1);
