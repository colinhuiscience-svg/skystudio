const baseUrl = process.env.SKY_BASE_URL || "http://127.0.0.1:3000";
const total = Math.min(Number(process.env.LOAD_REQUESTS || 200), 1000);
const concurrency = Math.min(Number(process.env.LOAD_CONCURRENCY || 20), 50);
const paths = ["/api/health", "/api/readiness"];
let next = 0;
let failures = 0;
const started = performance.now();

async function worker() {
  while (true) {
    const index = next++;
    if (index >= total) return;
    const path = paths[index % paths.length];
    try {
      const response = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(5000) });
      if (path === "/api/health" && response.status !== 200) failures++;
      if (path === "/api/readiness" && ![200, 503].includes(response.status)) failures++;
      await response.arrayBuffer();
    } catch {
      failures++;
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
const elapsed = performance.now() - started;
console.log(JSON.stringify({ baseUrl, total, concurrency, failures, elapsedMs: Math.round(elapsed), requestsPerSecond: Math.round(total / (elapsed / 1000)) }));
if (failures) process.exit(1);
