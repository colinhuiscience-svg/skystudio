import { describe, expect, it } from "vitest";
import { markedSegments } from "./annotatedText";
describe("persistent source markings", () => {
  it("keeps saved highlights after the temporary selection is cleared", () => {
    const segments = markedSegments("A finding and a method", [
      { quote: "finding", color: "yellow", style: "highlight" },
    ]);
    expect(segments.find(s => s.text === "finding")?.color).toBe("yellow");
  });
  it("combines an underline with an overlapping yellow selection", () => {
    const segments = markedSegments(
      "solar energy evidence",
      [{ quote: "solar energy", style: "underline" }],
      "energy"
    );
    expect(segments.find(s => s.text === "energy")).toMatchObject({
      underline: true,
      selected: true,
      color: "yellow",
    });
    expect(segments.map(s => s.text).join("")).toBe("solar energy evidence");
  });
  it("treats markup as literal text and marks repeated quoted passages", () => {
    const segments = markedSegments("<script>x</script> x", [
      { quote: "x", style: "underline" },
    ]);
    expect(segments.map(s => s.text).join("")).toBe("<script>x</script> x");
    expect(segments.filter(s => s.underline)).toHaveLength(2);
  });
});
