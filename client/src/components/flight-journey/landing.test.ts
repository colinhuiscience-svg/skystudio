import { describe, expect, it } from "vitest";
import { flightPose } from "./flightTimeline";
import { chapterCoordinate, flightReadingOffset } from "./useFlightJourney";

describe("Final landing after quiet pricing and FAQ", () => {
  it.each([false, true])(
    "lands in the last chapter without disturbing earlier reading (mobile=%s)",
    mobile => {
      const level = flightPose(6, mobile);
      expect(flightPose(7.7, mobile)).toEqual(level);
      expect(flightPose(8.2, mobile)).toEqual(level);
      const descending = flightPose(8.6, mobile);
      const resting = flightPose(9, mobile);
      expect(descending.position[1]).toBeLessThan(level.position[1]);
      expect(descending.position[1]).toBeGreaterThan(resting.position[1]);
      expect(descending.runway).toBeCloseTo(0.5);
      expect(resting.runway).toBe(1);
      expect(resting.rotation[0]).toBe(0);
      expect(flightPose(8.85, mobile)).toEqual(resting);
      expect(flightPose(99, mobile)).toEqual(resting);
      expect(flightPose(7.7, mobile)).toEqual(level);
    }
  );
  it("maps only the final section's real height to its landing interval", () => {
    const starts = [0, 100, 200, 300, 400, 500, 600, 700, 800];
    expect(chapterCoordinate(starts, 850, 1000)).toBe(8.25);
    expect(chapterCoordinate(starts, 950, 1000)).toBe(8.75);
    expect(chapterCoordinate(starts, 2000, 1000)).toBe(9);
    expect(chapterCoordinate(starts, 750, 1000)).toBe(7.5);
    expect(chapterCoordinate(starts, 750, 1300)).toBe(7.5);
  });
});

describe("Mobile itinerary pose alignment", () => {
  it("measures below the real sticky scene rather than before its anchor", () => {
    expect(flightReadingOffset(800, 174, 354)).toBe(378);
    const starts = [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000];
    const y = 2000 - 378;
    expect(
      chapterCoordinate(starts, y + flightReadingOffset(800, 174, 354))
    ).toBe(2);
  });
  it("omits unpinned/static scene height and keeps desktop's reading line", () => {
    expect(flightReadingOffset(800, 140)).toBe(256);
    expect(flightReadingOffset(500, 174)).toBe(198);
  });
});
