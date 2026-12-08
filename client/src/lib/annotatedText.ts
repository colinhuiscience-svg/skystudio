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

type QuoteGroup = {
  quote: string;
  // The earliest non-underline mark wins, including one with no color.
  highlightIndex: number | undefined;
  color: TextMark["color"];
  underline: boolean;
  selected: boolean;
};

// Lowercasing a whole Greek word gives final sigma (ς), whereas a quote
// containing just its uppercase Σ gives σ. Fold both forms identically.
const foldCase = (value: string) => value.toLowerCase().replace(/ς/g, "σ");

// Paint each source UTF-16 position at most once for this property. The
// successor pointers let later, lower-priority ranges skip already-painted
// positions. A nonzero value may also represent an uncolored highlight: it
// still has precedence over subsequent highlights.
class Coverage {
  readonly values: Uint8Array;
  readonly next: Int32Array;
  remaining: number;

  constructor(length: number) {
    this.values = new Uint8Array(length);
    this.next = new Int32Array(length + 1);
    for (let i = 0; i <= length; i++) this.next[i] = i;
    this.remaining = length;
  }

  private successor(position: number): number {
    let root = position;
    while (this.next[root] !== root) root = this.next[root];
    while (this.next[position] !== position) {
      const next = this.next[position];
      this.next[position] = root;
      position = next;
    }
    return root;
  }

  paint(start: number, end: number, value: number): void {
    let position = this.successor(start);
    while (position < end) {
      this.values[position] = value;
      this.remaining--;
      const next = this.successor(position + 1);
      this.next[position] = next;
      position = next;
    }
  }
}

export function markedSegments(
  text: string,
  marks: TextMark[],
  selected = ""
): MarkedSegment[] {
  if (!text) return [];

  // Identical folded quotes have identical occurrences. Combine them before
  // matching, while retaining the first highlight's input order and color.
  const groups: QuoteGroup[] = [];
  const groupByQuote = new Map<string, number>();
  const groupFor = (quote: string): QuoteGroup | undefined => {
    const foldedQuote = foldCase(quote.trim());
    if (!foldedQuote) return undefined;
    let index = groupByQuote.get(foldedQuote);
    if (index === undefined) {
      index = groups.length;
      groupByQuote.set(foldedQuote, index);
      groups.push({
        quote: foldedQuote,
        highlightIndex: undefined,
        color: undefined,
        underline: false,
        selected: false,
      });
    }
    return groups[index];
  };

  marks.forEach((mark, index) => {
    const group = groupFor(mark.quote);
    if (!group) return;
    if (mark.style === "underline") {
      group.underline = true;
    } else if (group.highlightIndex === undefined) {
      group.highlightIndex = index;
      group.color = mark.color;
    }
  });
  const selectedGroup = groupFor(selected);
  if (selectedGroup) selectedGroup.selected = true;
  if (!groups.length) {
    return [{ text, color: undefined, underline: false, selected: false }];
  }

  const foldedText = foldCase(text);
  // ECMAScript's locale-independent Unicode lowercase may expand a code point
  // (e.g. İ -> i + combining dot). Record only complete source-code-point
  // boundaries. A match cannot split a surrogate pair or an expansion.
  const sourceOffset = new Int32Array(foldedText.length + 1);
  sourceOffset.fill(-1);
  sourceOffset[0] = 0;
  let originalPosition = 0;
  let foldedPosition = 0;
  for (const codePoint of text) {
    originalPosition += codePoint.length;
    foldedPosition += foldCase(codePoint).length;
    sourceOffset[foldedPosition] = originalPosition;
  }

  const highlights = groups.some(group => group.highlightIndex !== undefined)
    ? new Coverage(text.length)
    : undefined;
  const underlines = groups.some(group => group.underline)
    ? new Coverage(text.length)
    : undefined;
  const selections = selectedGroup ? new Coverage(text.length) : undefined;

  // Group insertion order can be established by an underline before its first
  // highlight. Sort by the actual highlight order, not group insertion order.
  groups.sort(
    (a, b) =>
      (a.highlightIndex ?? Number.POSITIVE_INFINITY) -
      (b.highlightIndex ?? Number.POSITIVE_INFINITY)
  );
  for (const group of groups) {
    const needsPaint = () =>
      (group.highlightIndex !== undefined && highlights!.remaining > 0) ||
      (group.underline && underlines!.remaining > 0) ||
      (group.selected && selections!.remaining > 0);
    if (!needsPaint()) continue;

    // The marker 1 means an uncolored highlight, which must still prevent a
    // later colored highlight from winning. 2 and 3 represent the two colors.
    const highlightValue =
      group.color === "yellow" ? 2 : group.color === "green" ? 3 : 1;
    let position = 0;
    while (position < foldedText.length && needsPaint()) {
      const start = foldedText.indexOf(group.quote, position);
      if (start < 0) break;
      const end = start + group.quote.length;
      const sourceStart = sourceOffset[start];
      const sourceEnd = sourceOffset[end];
      if (sourceStart === -1 || sourceEnd === -1) {
        // An invalid partial expansion may precede a valid occurrence.
        position = start + 1;
        continue;
      }
      if (group.highlightIndex !== undefined && highlights!.remaining) {
        highlights!.paint(sourceStart, sourceEnd, highlightValue);
      }
      if (group.underline && underlines!.remaining) {
        underlines!.paint(sourceStart, sourceEnd, 1);
      }
      if (group.selected && selections!.remaining) {
        selections!.paint(sourceStart, sourceEnd, 1);
      }
      // Preserve the existing non-overlapping occurrence rule per quote.
      position = end;
    }
  }

  const segments: MarkedSegment[] = [];
  let start = 0;
  let color: MarkedSegment["color"];
  let underline = false;
  let isSelected = false;
  for (let position = 0; position <= text.length; position++) {
    const selectedHere = !!selections?.values[position];
    const highlight = highlights?.values[position];
    const colorHere = selectedHere
      ? "yellow"
      : highlight === 2
        ? "yellow"
        : highlight === 3
          ? "green"
          : undefined;
    const underlineHere = !!underlines?.values[position];
    if (
      position > 0 &&
      (position === text.length ||
        colorHere !== color ||
        underlineHere !== underline ||
        selectedHere !== isSelected)
    ) {
      segments.push({
        text: text.slice(start, position),
        color,
        underline,
        selected: isSelected,
      });
      start = position;
    }
    color = colorHere;
    underline = underlineHere;
    isSelected = selectedHere;
  }
  return segments;
}
