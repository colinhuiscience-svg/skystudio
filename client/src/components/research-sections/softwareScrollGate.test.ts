import { afterEach, describe, expect, it, vi } from "vitest";
import { SoftwareScrollGate } from "./softwareScrollGate";

afterEach(() => vi.useRealTimers());

describe("Software scroll redraw gate", () => {
  it("holds and cancels a pending frame, then resumes once after scroll settles", () => {
    vi.useFakeTimers();
    const cancelFrame = vi.fn(),
      resume = vi.fn();
    const gate = new SoftwareScrollGate(cancelFrame, resume, 160);
    expect(gate.holding).toBe(false);
    gate.hold();
    expect(gate.holding).toBe(true);
    expect(cancelFrame).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(159);
    expect(resume).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gate.holding).toBe(false);
    expect(resume).toHaveBeenCalledOnce();
  });
  it("coalesces repeated scroll events without an accumulating replay queue", () => {
    vi.useFakeTimers();
    const resume = vi.fn();
    const gate = new SoftwareScrollGate(vi.fn(), resume, 160);
    for (let i = 0; i < 50; i++) {
      gate.hold();
      vi.advanceTimersByTime(20);
    }
    expect(vi.getTimerCount()).toBe(1);
    expect(resume).not.toHaveBeenCalled();
    vi.advanceTimersByTime(160);
    expect(resume).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels without resuming after offscreen travel, context loss, or unmount", () => {
    vi.useFakeTimers();
    const resume = vi.fn();
    const gate = new SoftwareScrollGate(vi.fn(), resume, 160);
    gate.hold();
    gate.cancel();
    expect(gate.holding).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(resume).not.toHaveBeenCalled();
    gate.hold();
    vi.advanceTimersByTime(160);
    expect(resume).toHaveBeenCalledOnce();
  });
});
