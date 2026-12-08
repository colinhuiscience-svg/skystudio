import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
const source = readFileSync(
  new URL("./SectionRenderer.tsx", import.meta.url),
  "utf8"
);
const callback = source.match(
  /const timeout = setTimeout\([\s\S]*?\n      \}, 18_000\);/
)?.[0];
afterEach(() => vi.useRealTimers());
function attempt() {
  vi.useFakeTimers();
  if (!callback) throw Error("Missing actual model deadline");
  const controller = new AbortController();
  const pending = new Map([["rocket", controller]]);
  const assetFailures = new Set<string>();
  const status = { textContent: "" };
  const host = {
    dataset: { renderStatus: "loading" },
    querySelector: () => status,
  };
  const invalidate = vi.fn();
  const terminal = new Function(
    "setTimeout",
    "pending",
    "subject",
    "controller",
    "disposed",
    "failed",
    "host",
    "assetFailures",
    "invalidate",
    `let timedOut = false; ${callback}; return () => timedOut;`
  )(
    setTimeout,
    pending,
    "rocket",
    controller,
    false,
    false,
    host,
    assetFailures,
    invalidate
  );
  return {
    controller,
    pending,
    assetFailures,
    host,
    status,
    invalidate,
    terminal,
  };
}
describe("Actual renderer load deadlines", () => {
  it("terminalizes a hung parser at 18 seconds instead of retrying the same failed asset", () => {
    const load = attempt();
    vi.advanceTimersByTime(17_999);
    expect(load.pending.size).toBe(1);
    expect(load.host.dataset.renderStatus).toBe("loading");
    vi.advanceTimersByTime(1);
    expect(load.terminal()).toBe(true);
    expect(load.pending.size).toBe(0);
    expect(load.assetFailures.has("rocket")).toBe(true);
    expect(load.host.dataset.renderStatus).toBe("fallback");
    expect(load.status.textContent).toContain("content remains usable");
    expect(load.controller.signal.aborted).toBe(true);
    expect(load.invalidate).toHaveBeenCalledTimes(1);
  });
  it("releases a cancelled parser without declaring an asset failure", () => {
    const load = attempt();
    load.controller.abort();
    vi.advanceTimersByTime(18_000);
    expect(load.pending.size).toBe(0);
    expect(load.assetFailures.size).toBe(0);
    expect(load.terminal()).toBe(false);
    expect(load.host.dataset.renderStatus).toBe("loading");
  });
  it("prunes an obsolete pending load during native scrolling, even without a draw", () => {
    const load = attempt();
    const declaration = source.match(
      /const prunePending = \(\) => \{[\s\S]*?\n    \};/
    )?.[0];
    const nativeScroll = source.match(
      /const onNativeScroll = \(\) => \{[\s\S]*?\n    \};/
    )?.[0];
    expect(nativeScroll).toContain("prunePending();");
    if (!declaration) throw Error("Missing actual offscreen-load pruning");
    const hosts = [{ dataset: { researchObject: "rocket" } }];
    const prune = new Function(
      "pending",
      "hosts",
      "visible",
      "innerHeight",
      `${declaration}; return prunePending;`
    )(load.pending, hosts, () => false, 800);
    prune();
    expect(load.controller.signal.aborted).toBe(true);
    vi.advanceTimersByTime(18_000);
    expect(load.pending.size).toBe(0);
    expect(load.assetFailures.size).toBe(0);
    expect(load.host.dataset.renderStatus).toBe("loading");
  });
  it("never removes or fails a newer attempt sharing the same subject", () => {
    const load = attempt();
    const replacement = new AbortController();
    load.pending.set("rocket", replacement);
    vi.advanceTimersByTime(18_000);
    expect(load.pending.get("rocket")).toBe(replacement);
    expect(replacement.signal.aborted).toBe(false);
    expect(load.assetFailures.size).toBe(0);
    expect(load.host.dataset.renderStatus).toBe("loading");
    expect(load.invalidate).not.toHaveBeenCalled();
  });
});
