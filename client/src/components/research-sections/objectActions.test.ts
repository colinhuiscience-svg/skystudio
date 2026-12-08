import { describe, expect, it } from "vitest";
import { RESEARCH_SUBJECTS } from "./sectionMotion";
import {
  OBJECT_ACTIONS,
  objectActionPose,
  ObjectActionTimeline,
} from "./objectActions";
describe("Bounded object click actions", () => {
  it.each(RESEARCH_SUBJECTS.map(item => item.subject))(
    "plays a distinct finite %s action then returns to the original pose",
    subject => {
      const start = objectActionPose(subject, 0),
        end = objectActionPose(subject, 1);
      expect(end.rotation).toEqual(start.rotation);
      expect(end.position).toEqual(start.position);
      expect(end.pulse).toBe(0);
      expect(OBJECT_ACTIONS[subject].duration).toBeLessThanOrEqual(1800);
      for (const p of [
        NaN,
        Infinity,
        -Infinity,
        -99,
        0,
        0.25,
        0.5,
        0.75,
        1,
        99,
      ]) {
        const pose = objectActionPose(subject, p);
        expect(
          [...pose.rotation, ...pose.position, pose.pulse].every(
            Number.isFinite
          )
        ).toBe(true);
        expect(pose.pulse).toBeGreaterThanOrEqual(0);
        expect(pose.pulse).toBeLessThanOrEqual(1);
        expect(Math.max(...pose.position.map(Math.abs))).toBeLessThanOrEqual(
          0.22
        );
      }
      expect(objectActionPose(subject, 0.25).rotation).not.toEqual(
        start.rotation
      );
    }
  );
  it("rejects repeated clicks without queueing or restarting the current action", () => {
    const timeline = new ObjectActionTimeline();
    expect(timeline.begin("plane", 100)).toBe(true);
    expect(timeline.begin("plane", 500)).toBe(false);
    expect(timeline.sample("plane", 1000).progress).toBeCloseTo(0.5);
    expect(timeline.sample("plane", 1900).active).toBe(false);
    expect(timeline.sample("plane", 1900).rotation).toEqual([0, 0, 0]);
    expect(timeline.begin("plane", 2000)).toBe(true);
  });
  it("cancels individual/offscreen and all hidden/paused actions without retaining a pending replay", () => {
    const timeline = new ObjectActionTimeline();
    timeline.begin("book", 0);
    timeline.begin("bell", 0);
    timeline.cancel("book");
    expect(timeline.sample("book", 500).active).toBe(false);
    expect(timeline.sample("bell", 500).active).toBe(true);
    timeline.cancel();
    expect(timeline.sample("bell", 600).pulse).toBe(0);
    expect(timeline.sample("bell", 600).active).toBe(false);
  });
});
