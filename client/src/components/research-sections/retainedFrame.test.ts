import { describe, expect, it } from "vitest";
import { retainedFrameShift, type RetainedFrame } from "./retainedFrame";

const viewport = { width: 1280, height: 800, pixelRatio: 1 };
const rect = {
  left: 100,
  top: 100,
  right: 650,
  bottom: 650,
  width: 550,
  height: 550,
};
const plane = { id: "plane" };
const rocket = { id: "rocket" };
const snapshot: RetainedFrame<typeof plane> = { host: plane, rect, viewport };
const shifted = { ...rect, top: 80, bottom: 630 };

describe("retained software WebGL frame eligibility", () => {
  it("translates one fully captured subject in both scroll directions", () => {
    expect(
      retainedFrameShift(snapshot, [{ host: plane, rect: shifted }], viewport)
    ).toEqual({ x: 0, y: -20 });
    expect(
      retainedFrameShift(snapshot, [{ host: plane, rect }], viewport)
    ).toEqual({ x: 0, y: 0 });
  });
  it("never reuses one anchor for two independently moving subjects", () => {
    expect(
      retainedFrameShift(
        snapshot,
        [
          { host: plane, rect: shifted },
          { host: rocket, rect },
        ],
        viewport
      )
    ).toBeNull();
  });
  it("does not treat a previously cached but absent subject as part of the snapshot", () => {
    expect(
      retainedFrameShift(snapshot, [{ host: rocket, rect }], viewport)
    ).toBeNull();
    expect(
      retainedFrameShift(null, [{ host: plane, rect }], viewport)
    ).toBeNull();
  });
  it("does not reuse a frame captured or currently clipped by the viewport", () => {
    const clipped = { ...rect, top: -20, bottom: 530 };
    expect(
      retainedFrameShift(
        { ...snapshot, rect: clipped },
        [{ host: plane, rect }],
        viewport
      )
    ).toBeNull();
    expect(
      retainedFrameShift(snapshot, [{ host: plane, rect: clipped }], viewport)
    ).toBeNull();
    expect(retainedFrameShift(snapshot, [], viewport)).toBeNull();
  });
  it("requires stable dimensions and viewport size", () => {
    expect(
      retainedFrameShift(
        snapshot,
        [{ host: plane, rect: { ...rect, right: 700, width: 600 } }],
        viewport
      )
    ).toBeNull();
    expect(
      retainedFrameShift(snapshot, [{ host: plane, rect }], {
        ...viewport,
        height: 700,
      })
    ).toBeNull();
    expect(
      retainedFrameShift(snapshot, [{ host: plane, rect }], {
        ...viewport,
        pixelRatio: 2,
      })
    ).toBeNull();
  });
});
