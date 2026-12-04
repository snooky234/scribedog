// The editor counts lines in what it would write; a code agent reads the
// file. Usually the two are the same text. When they are not (the editor
// writes a table separator differently, or the file has two blank lines
// where the editor writes one), the lines are matched with a line diff:
// unchanged lines map one to one, and a line inside a changed stretch maps
// to that stretch in the file as a whole.

import type { LineRange } from "@/lib/editor/selectionLines";
import { diffLines } from "@/lib/textDiff";

type Segment =
  /** One unchanged line. */
  | { kind: "equal"; from: number; to: number }
  /** A stretch of changed lines: from..fromEnd in `from`, to..toEnd in `to` (0-based, end exclusive). */
  | { kind: "changed"; from: number; fromEnd: number; to: number; toEnd: number };

function segmentsOf(fromText: string, toText: string): Segment[] {
  const segments: Segment[] = [];
  let fromLine = 0;
  let toLine = 0;
  let open: Extract<Segment, { kind: "changed" }> | null = null;

  for (const op of diffLines(fromText, toText)) {
    if (op.type === "equal") {
      open = null;
      segments.push({ kind: "equal", from: fromLine, to: toLine });
      fromLine += 1;
      toLine += 1;
      continue;
    }

    if (!open) {
      open = { kind: "changed", from: fromLine, fromEnd: fromLine, to: toLine, toEnd: toLine };
      segments.push(open);
    }

    if (op.type === "remove") {
      fromLine += 1;
      open.fromEnd = fromLine;
    } else {
      toLine += 1;
      open.toEnd = toLine;
    }
  }

  return segments;
}

/** The 0-based line in `to` for a 0-based line of `from`; `edge` picks the start or the end of a changed stretch. */
function mapLine(segments: Segment[], line: number, edge: "start" | "end", toLineCount: number): number {
  for (const segment of segments) {
    if (segment.kind === "equal") {
      if (segment.from === line) {
        return segment.to;
      }
      continue;
    }

    if (line >= segment.from && line < segment.fromEnd) {
      if (segment.toEnd > segment.to) {
        return edge === "start" ? segment.to : segment.toEnd - 1;
      }
      // Lines the file does not have: the nearest line of the file.
      return edge === "start" ? segment.to : segment.to - 1;
    }
  }

  return toLineCount - 1;
}

/** `range` (lines of `fromText`) as lines of `toText`, clamped to the text. */
export function mapLineRange(range: LineRange, fromText: string, toText: string): LineRange {
  const toLineCount = Math.max(1, toText.split("\n").length);

  if (fromText === toText) {
    return range;
  }

  const segments = segmentsOf(fromText, toText);
  const clamp = (line: number) => Math.min(Math.max(line, 0), toLineCount - 1);
  const start = clamp(mapLine(segments, range.start - 1, "start", toLineCount));
  const end = clamp(mapLine(segments, range.end - 1, "end", toLineCount));

  return { start: start + 1, end: Math.max(start, end) + 1 };
}
