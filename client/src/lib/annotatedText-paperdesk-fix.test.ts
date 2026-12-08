import { describe, expect, it } from "vitest";
import {
  markedSegments,
  type MarkedSegment,
  type TextMark,
} from "./annotatedText";

// Deliberately slow reference for short generated inputs. Folded offsets are
// mapped via original code-point boundaries, not used as string-slice offsets.
function referenceSegments(
  text: string,
  marks: TextMark[],
  selected = ""
): MarkedSegment[] {
  const foldedText = text.toLowerCase().replace(/ς/g, "σ");
  const boundaries = new Map<number, number>([[0, 0]]);
  for (let offset = 0; offset < text.length; ) {
    const codePoint = text.codePointAt(offset)!;
    offset += codePoint > 0xffff ? 2 : 1;
    boundaries.set(
      text.slice(0, offset).toLowerCase().replace(/ς/g, "σ").length,
      offset
    );
  }
  const ranges: Array<{
    start: number;
    end: number;
    mark: TextMark;
    selected: boolean;
  }> = [];
  const items = marks.map(mark => ({ mark, selected: false }));
  if (selected.trim()) {
    items.push({
      mark: { quote: selected.trim(), color: "yellow", style: "highlight" },
      selected: true,
    });
  }
  for (const item of items) {
    const quote = item.mark.quote.trim().toLowerCase().replace(/ς/g, "σ");
    if (!quote) continue;
    let position = 0;
    while (position < foldedText.length) {
      const start = foldedText.indexOf(quote, position);
      if (start < 0) break;
      const end = start + quote.length;
      const originalStart = boundaries.get(start);
      const originalEnd = boundaries.get(end);
      if (originalStart !== undefined && originalEnd !== undefined) {
        ranges.push({ start: originalStart, end: originalEnd, ...item });
        position = end;
      } else {
        position = start + 1;
      }
    }
  }
  const points = [
    ...new Set([0, text.length, ...ranges.flatMap(r => [r.start, r.end])]),
  ].sort((a, b) => a - b);
  const segments: MarkedSegment[] = [];
  points.slice(0, -1).forEach((start, index) => {
    const end = points[index + 1];
    const active = ranges.filter(r => r.start <= start && r.end >= end);
    const highlight =
      active.find(r => r.selected) ||
      active.find(r => r.mark.style !== "underline");
    const segment = {
      text: text.slice(start, end),
      color: highlight?.mark.color,
      underline: active.some(r => r.mark.style === "underline"),
      selected: active.some(r => r.selected),
    };
    const previous = segments[segments.length - 1];
    if (
      previous &&
      previous.color === segment.color &&
      previous.underline === segment.underline &&
      previous.selected === segment.selected
    ) {
      previous.text += segment.text;
    } else {
      segments.push(segment);
    }
  });
  return segments;
}

describe("paperdesk-fix independent sigma-folded reference and existing coverage", () => {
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

  it("maps Unicode lowercase expansion offsets back to the source", () => {
    const text = "İ Solar evidence";
    const segments = markedSegments(text, [{ quote: "Solar", color: "green" }]);
    expect(segments.filter(s => s.color === "green").map(s => s.text)).toEqual([
      "Solar",
    ]);
    expect(segments.map(s => s.text).join("")).toBe(text);
  });

  it("handles expanding case mappings inside consecutive matches", () => {
    const text = "İİ i\u0307 𐐀 solar";
    const segments = markedSegments(text, [
      { quote: "i\u0307", style: "underline" },
    ]);
    expect(segments.filter(s => s.underline).map(s => s.text)).toEqual([
      "İİ",
      "i\u0307",
    ]);
    expect(segments.map(s => s.text).join("")).toBe(text);
    expect(
      markedSegments("i\u0307", [{ quote: "İ", color: "green" }])[0].color
    ).toBe("green");
  });

  it("does not match part of one expanded code point or split a surrogate pair", () => {
    expect(
      markedSegments("xiİi\u0307", [{ quote: "i", color: "yellow" }])
        .filter(s => s.color)
        .map(s => s.text)
    ).toEqual(["i", "i"]);
    const text = "😀\ude00";
    const segments = markedSegments(text, [
      { quote: "\ude00", color: "green" },
    ]);
    expect(segments.filter(s => s.color).map(s => s.text)).toEqual(["\ude00"]);
    expect(segments.map(s => s.text).join("")).toBe(text);
  });

  it("processes marks after the 200th without silently dropping them", () => {
    const marks: TextMark[] = Array.from({ length: 200 }, (_, i) => ({
      quote: `absent-${i}`,
    }));
    marks.push(
      { quote: "target", color: "green" },
      { quote: "target", style: "underline" }
    );
    expect(markedSegments("TARGET", marks)).toEqual([
      { text: "TARGET", color: "green", underline: true, selected: false },
    ]);
  });

  it("keeps first-highlight ordering while selection and underline overlap", () => {
    const text = "abcdefghij";
    const segments = markedSegments(
      text,
      [
        { quote: "bcdef", color: "green" },
        { quote: "defgh", color: "yellow" },
        { quote: "cdefg", style: "underline" },
      ],
      "ef"
    );
    expect(segments).toEqual(
      referenceSegments(
        text,
        [
          { quote: "bcdef", color: "green" },
          { quote: "defgh", color: "yellow" },
          { quote: "cdefg", style: "underline" },
        ],
        "ef"
      )
    );
    expect(segments.find(s => s.text === "cd")).toMatchObject({
      color: "green",
      underline: true,
    });
    expect(segments.find(s => s.text === "ef")).toMatchObject({
      color: "yellow",
      underline: true,
      selected: true,
    });
    expect(segments.find(s => s.text === "h")).toMatchObject({
      color: "yellow",
      underline: false,
    });
    expect(
      markedSegments("abc", [
        { quote: "abc" },
        { quote: "abc", color: "green" },
      ])[0].color
    ).toBeUndefined();
    const earlierUnderline = markedSegments("xy", [
      { quote: "x", style: "underline" },
      { quote: "xy", color: "green" },
      { quote: "X", color: "yellow" },
    ]);
    expect(earlierUnderline[0]).toMatchObject({
      text: "x",
      color: "green",
      underline: true,
    });
  });

  it("uses non-overlapping matches per quote, including adjacent occurrences", () => {
    const segments = markedSegments("aAaAa", [{ quote: "aa", color: "green" }]);
    expect(segments.map(s => s.text)).toEqual(["aAaA", "a"]);
    expect(segments.map(s => s.color)).toEqual(["green", undefined]);
    expect(markedSegments("", [{ quote: "anything" }])).toEqual([]);
    expect(markedSegments("plain", [{ quote: "  " }], " \n ")).toEqual([
      { text: "plain", color: undefined, underline: false, selected: false },
    ]);
  });

  it("coalesces only visibly equivalent regions across different matches", () => {
    expect(
      markedSegments(
        "abcdefghij",
        [
          { quote: "abc", color: "green" },
          { quote: "cdef", color: "green" },
          { quote: "defg", color: "green" },
          { quote: "h", color: "green" },
          { quote: "i", color: "green" },
          { quote: "bc", style: "underline" },
          { quote: "cdef", style: "underline" },
        ],
        "de"
      )
    ).toEqual([
      { text: "a", color: "green", underline: false, selected: false },
      { text: "bc", color: "green", underline: true, selected: false },
      { text: "de", color: "yellow", underline: true, selected: true },
      { text: "f", color: "green", underline: true, selected: false },
      { text: "ghi", color: "green", underline: false, selected: false },
      { text: "j", color: undefined, underline: false, selected: false },
    ]);

    // An uncolored earlier highlight still masks a later colored highlight.
    expect(
      markedSegments("abc", [
        { quote: "bc" },
        { quote: "abc", color: "green" },
        { quote: "abc", style: "underline" },
      ])
    ).toEqual([
      { text: "a", color: "green", underline: true, selected: false },
      { text: "bc", color: undefined, underline: true, selected: false },
    ]);
    // Equal yellow colors must not hide a selected-state transition.
    expect(
      markedSegments("abc", [{ quote: "abc", color: "yellow" }], "b")
    ).toEqual([
      { text: "a", color: "yellow", underline: false, selected: false },
      { text: "b", color: "yellow", underline: false, selected: true },
      { text: "c", color: "yellow", underline: false, selected: false },
    ]);
  });

  it("collapses 10,000 adjacent occurrences to one segment", () => {
    const text = "a".repeat(10000);
    expect(markedSegments(text, [{ quote: "a", color: "green" }])).toEqual([
      { text, color: "green", underline: false, selected: false },
    ]);
  });

  it("retains all segments when the visible color really alternates", () => {
    const text = "ab".repeat(5000);
    const segments = markedSegments(text, [
      { quote: "a", color: "green" },
      { quote: "b", color: "yellow" },
    ]);
    expect(segments).toHaveLength(10000);
    expect(segments.map(segment => segment.text).join("")).toBe(text);
    expect(
      segments.every((segment, i) =>
        i % 2
          ? segment.text === "b" && segment.color === "yellow"
          : segment.text === "a" && segment.color === "green"
      )
    ).toBe(true);
  });

  it("handles 2,048 distinct repeated quotes and still renders later marks", () => {
    let seed = 123456789;
    const alphabet = "abcdefghijklmnop";
    let period = "";
    for (let i = 0; i < 512; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      period += alphabet[(seed >>> 0) % alphabet.length];
    }
    const circular = period.repeat(3);
    const marks: TextMark[] = Array.from({ length: 2048 }, (_, i) => ({
      quote: circular.slice(i % 512, (i % 512) + 8 + Math.floor(i / 512)),
      color: "green",
    }));
    expect(new Set(marks.map(mark => mark.quote)).size).toBe(2048);
    const repeated = period.repeat(20).slice(0, 9993);
    expect(
      marks.every(mark => {
        const first = repeated.indexOf(mark.quote);
        return first >= 0 && repeated.indexOf(mark.quote, first + 1) >= 0;
      })
    ).toBe(true);
    marks.push({ quote: "WXYZWT", color: "yellow" });
    marks.push({ quote: "XY", style: "underline" });
    const text = `${repeated} WXYZWT`;
    expect(text).toHaveLength(10000);

    const start = performance.now();
    const segments = markedSegments(text, marks, "ZW");
    const elapsed = performance.now() - start;
    expect(segments).toEqual([
      { text: repeated, color: "green", underline: false, selected: false },
      { text: " ", color: undefined, underline: false, selected: false },
      { text: "W", color: "yellow", underline: false, selected: false },
      { text: "XY", color: "yellow", underline: true, selected: false },
      { text: "ZW", color: "yellow", underline: false, selected: true },
      { text: "T", color: "yellow", underline: false, selected: false },
    ]);
    // A generous guard catches severe regressions without treating this as a
    // device-independent latency promise.
    expect(elapsed).toBeLessThan(2000);
  }, 6000);

  it("agrees with a reference across deterministic mixed-Unicode cases", () => {
    let seed = 0x41c6ce57;
    const next = (n: number) => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) % n;
    };
    const alphabet = [
      "a",
      "A",
      "b",
      "B",
      "İ",
      "i",
      "\u0307",
      "é",
      "É",
      "Σ",
      "σ",
      "ς",
      "𐐀",
      "𐐨",
      "😀",
      "\ud83d",
      "\ude00",
      " ",
      ".",
    ];
    const randomText = (max: number) =>
      Array.from(
        { length: next(max + 1) },
        () => alphabet[next(alphabet.length)]
      ).join("");
    for (let trial = 0; trial < 1500; trial++) {
      const text = randomText(28);
      const marks: TextMark[] = Array.from({ length: next(9) }, () => {
        const choices = [...text];
        const start = next(choices.length + 1);
        const quote = next(3)
          ? choices.slice(start, start + next(5)).join("")
          : randomText(3);
        const style = [undefined, "highlight", "underline"][next(3)];
        const color = [undefined, "yellow", "green"] as const;
        return { quote, style, color: color[next(color.length)] };
      });
      const selected = next(2) ? randomText(3) : "";
      const actual = markedSegments(text, marks, selected);
      expect(
        actual,
        `trial ${trial}: ${JSON.stringify({ text, marks, selected })}`
      ).toEqual(referenceSegments(text, marks, selected));
      expect(actual.map(s => s.text).join("")).toBe(text);
    }
  });

  it("bounds repeated-match work for hundreds of duplicate marks", () => {
    const text = "a ".repeat(5000);
    const marks: TextMark[] = Array.from({ length: 400 }, (_, i) => ({
      quote: i % 2 ? "A" : "a",
      color: i === 0 ? "green" : "yellow",
      style: i % 3 === 1 ? "underline" : "highlight",
    }));
    const start = performance.now();
    const segments = markedSegments(text, marks);
    const elapsed = performance.now() - start;
    expect(segments.map(s => s.text).join("")).toBe(text);
    expect(
      segments.filter(s => s.color === "green" && s.underline)
    ).toHaveLength(5000);
    expect(elapsed).toBeLessThan(2000);
  }, 6000);
});

describe("paperdesk-fix explicit Greek sigma semantics", () => {
  it.each(["Σ", "σ", "ς"])(
    "matches final sigma with selected quote %s",
    quote => {
      const text = "😀 İ ΟΣ";
      const result = markedSegments(text, [], quote);
      expect(result.filter(s => s.selected).map(s => s.text)).toEqual(["Σ"]);
      expect(result.map(s => s.text).join("")).toBe(text);
    }
  );
  it("combines saved sigma highlight/underline without changing first highlight priority", () => {
    expect(
      markedSegments("ΟΣ", [
        { quote: "Σ", color: "green" },
        { quote: "ς", color: "yellow" },
        { quote: "σ", style: "underline" },
      ])
    ).toEqual([
      { text: "Ο", color: undefined, underline: false, selected: false },
      { text: "Σ", color: "green", underline: true, selected: false },
    ]);
    expect(
      markedSegments("ΟΣ", [{ quote: "Σ", style: "underline" }], "ς")[1]
    ).toMatchObject({ text: "Σ", selected: true, underline: true });
  });
});
