export type TextMark = {
  quote: string;
  color?: "yellow" | "green";
  style?: string;
};
export type MarkedSegment = {
  text: string;
  color?: "yellow" | "green";
  underline: boolean;
  selected: boolean;
};

export function markedSegments(
  text: string,
  marks: TextMark[],
  selected = ""
): MarkedSegment[] {
  const ranges: Array<{
    start: number;
    end: number;
    mark: TextMark;
    selected: boolean;
  }> = [];
  for (const item of [
    ...marks.slice(0, 200).map(mark => ({ mark, selected: false })),
    ...(selected.trim()
      ? [
          {
            mark: {
              quote: selected.trim(),
              color: "yellow" as const,
              style: "highlight",
            },
            selected: true,
          },
        ]
      : []),
  ]) {
    const quote = item.mark.quote.trim();
    if (!quote) continue;
    let position = 0;
    while (position < text.length) {
      const start = text
        .toLocaleLowerCase()
        .indexOf(quote.toLocaleLowerCase(), position);
      if (start < 0) break;
      ranges.push({ start, end: start + quote.length, ...item });
      position = start + quote.length;
    }
  }
  const points = [
    ...new Set([
      0,
      text.length,
      ...ranges.flatMap(range => [range.start, range.end]),
    ]),
  ].sort((a, b) => a - b);
  return points.slice(0, -1).map((start, index) => {
    const end = points[index + 1];
    const active = ranges.filter(
      range => range.start <= start && range.end >= end
    );
    const highlight =
      active.find(range => range.selected) ||
      active.find(range => range.mark.style !== "underline");
    return {
      text: text.slice(start, end),
      color: highlight?.mark.color,
      underline: active.some(range => range.mark.style === "underline"),
      selected: active.some(range => range.selected),
    };
  });
}
