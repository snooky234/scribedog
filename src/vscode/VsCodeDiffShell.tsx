import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { setCompareDecorations } from "@/lib/editor/compareHighlight";
import { buildCompareExtensions } from "@/lib/editor/extensions";
import {
  alignSpacers,
  computeRenderedDiff,
  topLevelPairs,
  type RenderedDiff,
  type RenderedDiffSide
} from "@/lib/editor/renderedDiff";
import { EditorFileContext } from "@/lib/editorFileContext";
import { getZenFontScale } from "@/lib/zenFontZoom";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

import { onHostMessage, postToHost } from "@/platform/vscode/bridge";

import type { HostToWebview, RenderedDiffTexts } from "./protocol";
import { setThemeKind, setThemeSetting } from "./themeBridge";

import "./diff.css";

type InitMessage = Extract<HostToWebview, { type: "init" }>;
type SideName = "original" | "modified";

const HUNK_ATTRIBUTE = "data-rdiff-hunk";
/**
 * Index of a spacer among its side's pairs. Looked up in the page, not kept
 * from toDOM: ProseMirror reuses a widget with an unchanged key instead of
 * drawing it again.
 */
const SPACER_ATTRIBUTE = "data-rdiff-spacer";
/** Below this height a spacer evens out a few pixels and stays plain. */
const MIN_HATCHED_HEIGHT = 12;
/** Where in the visible height the two sides are lined up, and a change is scrolled to. */
const ALIGN_SHARE = 0.3;

/**
 * The tints of one side: on the left what the new version lost (red), on the
 * right what it gained (green), the words that differ inside a changed block
 * stronger. In front of every top-level block that has a counterpart, and at
 * the end, an empty spacer that alignSides() makes as tall as needed to keep
 * both sides level; where the other side has blocks this one has none of,
 * the spacer carries a line in their colour. A gap the spacers cannot take
 * (inside a list or table) gets the line alone. Each run's first mark carries
 * its index for the previous/next buttons.
 */
function buildSideDecorations(
  doc: ProseMirrorNode,
  side: RenderedDiffSide,
  tint: "removed" | "added",
  spacerPositions: readonly number[]
): DecorationSet {
  const gapTint = tint === "removed" ? "added" : "removed";
  const decorations: Decoration[] = [];
  const marked = new Set<number>();
  const hunkAttribute = (hunk: number): Record<string, string> => {
    if (marked.has(hunk)) {
      return {};
    }

    marked.add(hunk);
    return { [HUNK_ATTRIBUTE]: String(hunk) };
  };
  const widget = (pos: number, key: string, className: string, attributes: Record<string, string>) =>
    Decoration.widget(
      pos,
      () => {
        const element = document.createElement("div");
        element.className = className;
        element.setAttribute("contenteditable", "false");

        for (const [name, value] of Object.entries(attributes)) {
          element.setAttribute(name, value);
        }

        return element;
      },
      { side: -1, key, ignoreSelection: true }
    );

  for (const block of side.blocks) {
    decorations.push(
      Decoration.node(block.from, block.to, { class: `rdiff-block rdiff-block--${tint}`, ...hunkAttribute(block.hunk) })
    );
  }

  for (const range of side.words) {
    decorations.push(Decoration.inline(range.from, range.to, { class: `rdiff-word rdiff-word--${tint}` }));
  }

  const gapAt = new Map(side.gaps.map((gap) => [gap.pos, gap]));

  spacerPositions.forEach((pos, index) => {
    const gap = gapAt.get(pos);
    gapAt.delete(pos);
    const className = gap ? `rdiff-spacer rdiff-spacer--${gapTint}` : "rdiff-spacer";
    decorations.push(
      widget(pos, `rdiff-spacer-${index}-${gap ? gapTint : ""}`, className, {
        [SPACER_ATTRIBUTE]: String(index),
        ...(gap ? hunkAttribute(gap.hunk) : {})
      })
    );
  });

  for (const gap of gapAt.values()) {
    decorations.push(widget(gap.pos, `rdiff-gap-${gap.hunk}`, `rdiff-gap rdiff-gap--${gapTint}`, hunkAttribute(gap.hunk)));
  }

  return DecorationSet.create(doc, decorations);
}

/** A change in the overview ruler: where it lies, as shares of its side's whole height. */
type OverviewMark = { top: number; height: number };

/**
 * Where a side's tinted blocks lie, as shares of its scroll height, for the
 * overview ruler. Both sides are lined up, so their shares agree.
 */
function overviewMarks(editor: Editor, container: HTMLElement): OverviewMark[] {
  const total = container.scrollHeight;

  if (total <= 0) {
    return [];
  }

  const containerTop = container.getBoundingClientRect().top - container.scrollTop;
  const marks: OverviewMark[] = [];

  editor.view.dom.querySelectorAll<HTMLElement>(".rdiff-block").forEach((element) => {
    const rect = element.getBoundingClientRect();

    if (rect.height > 0) {
      marks.push({ top: (rect.top - containerTop) / total, height: rect.height / total });
    }
  });

  return marks;
}

const heightOf = (element: HTMLElement | undefined) => (element ? Number.parseFloat(element.style.height) || 0 : 0);

function spacersOf(editor: Editor): HTMLElement[] {
  const spacers: HTMLElement[] = [];

  editor.view.dom.querySelectorAll<HTMLElement>(`[${SPACER_ATTRIBUTE}]`).forEach((element) => {
    spacers[Number(element.getAttribute(SPACER_ATTRIBUTE))] = element;
  });

  return spacers;
}

/** Top of the element a document position starts, in the scroll container's content coordinates. */
function topOf(editor: Editor, container: HTMLElement, pos: number): number | null {
  const node = editor.view.nodeDOM(pos);

  if (!(node instanceof HTMLElement)) {
    return null;
  }

  return node.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
}

/** Piecewise linear: the point of `to` that corresponds to `value` on `from`. */
function interpolate(points: [number, number][], value: number, fromIndex: 0 | 1): number {
  const toIndex = fromIndex === 0 ? 1 : 0;

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const next = points[index];

    if (value <= next[fromIndex]) {
      const span = next[fromIndex] - previous[fromIndex];
      const share = span > 0 ? (value - previous[fromIndex]) / span : 0;
      return previous[toIndex] + share * (next[toIndex] - previous[toIndex]);
    }
  }

  const last = points[points.length - 1];
  return last ? last[toIndex] : value;
}

function useDiffEditor() {
  return useEditor({
    extensions: buildCompareExtensions(),
    content: "",
    editable: false,
    editorProps: {
      attributes: { class: "editor-view__surface rdiff__surface prose dark:prose-invert max-w-none" }
    }
  });
}

/**
 * Sets the markdown into a read-only editor and reports when it is in. Outside
 * React's commit, like the reference pane: image node views are React
 * renderers.
 */
function useContent(editor: Editor | null, markdown: string, renderHtml: boolean): number {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!editor) {
      return;
    }

    let cancelled = false;

    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed) {
        return;
      }

      try {
        editor.commands.setContent(markdown);
      } catch (error) {
        postToHost({ type: "log", message: `Rendered diff: ${String(error)}` });
      }

      setRevision((value) => value + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [editor, markdown, renderHtml]);

  return revision;
}

/**
 * Two versions of a note side by side, read-only and rendered, with the
 * changes tinted the way a code diff tints lines. Scrolling one side scrolls
 * the other so that the same passage stays level.
 */
export function VsCodeDiffShell({ init, diff: initialDiff }: { init: InitMessage; diff: RenderedDiffTexts }) {
  const { t } = useTranslation();
  const [diff, setDiff] = useState(initialDiff);
  const [result, setResult] = useState<RenderedDiff | null>(null);
  const [activeHunk, setActiveHunk] = useState(-1);
  const renderHtml = useEditorSettingsStore((state) => state.renderHtml);
  const viewFontSizePt = useEditorSettingsStore((state) => state.viewFontSizePt);

  const originalEditor = useDiffEditor();
  const modifiedEditor = useDiffEditor();
  const originalRevision = useContent(originalEditor, diff.original, renderHtml);
  const modifiedRevision = useContent(modifiedEditor, diff.modified, renderHtml);

  const originalScroll = useRef<HTMLDivElement>(null);
  const modifiedScroll = useRef<HTMLDivElement>(null);
  // Content coordinates of the anchors on both sides, measured when needed
  // and dropped whenever a side changes its height.
  const pointsRef = useRef<[number, number][] | null>(null);
  // The side the user scrolls; the other side's scroll events are echoes.
  const leaderRef = useRef<{ side: SideName; until: number } | null>(null);
  // After a jump to a change both sides were placed; until then neither follows.
  const pinnedUntilRef = useRef(0);
  // The pairs of top-level blocks the sides are lined up at, the last pair
  // being the two ends; each has a spacer in front of it on both sides.
  const pairsRef = useRef<[number, number][]>([]);
  const alignFrame = useRef<number | null>(null);
  const [overview, setOverview] = useState<{ original: OverviewMark[]; modified: OverviewMark[] }>({
    original: [],
    modified: []
  });
  const overviewTrack = useRef<HTMLDivElement>(null);
  const overviewSlider = useRef<HTMLDivElement>(null);
  // Where in the slider it was grabbed, in pixels, while it is dragged.
  const dragOffset = useRef<number | null>(null);

  /** The slider shows which part of the pages is on screen. Set directly: it moves with every scroll. */
  const placeSlider = useCallback(() => {
    const container = modifiedScroll.current;
    const slider = overviewSlider.current;

    if (!container || !slider || container.scrollHeight <= 0) {
      return;
    }

    slider.style.top = `${(container.scrollTop / container.scrollHeight) * 100}%`;
    slider.style.height = `${Math.min(1, container.clientHeight / container.scrollHeight) * 100}%`;
  }, []);

  const measureOverview = useCallback(() => {
    const left = originalScroll.current;
    const right = modifiedScroll.current;

    if (!originalEditor || !modifiedEditor || !left || !right) {
      return;
    }

    setOverview({ original: overviewMarks(originalEditor, left), modified: overviewMarks(modifiedEditor, right) });
    placeSlider();
  }, [originalEditor, modifiedEditor, placeSlider]);

  useEffect(
    () =>
      onHostMessage((message) => {
        switch (message.type) {
          case "diffUpdate":
            setDiff(message.diff);
            return;
          case "theme":
            setThemeKind(message.theme);
            return;
          case "themeSetting":
            setThemeSetting(message.setting);
            return;
          case "renderHtml":
            useEditorSettingsStore.getState().setRenderHtml(message.enabled);
            return;
          default:
            return;
        }
      }),
    []
  );

  /**
   * Lines both sides up, like a code diff with its filler rows: every pair of
   * top-level blocks starts at the same height, and both pages end at the same
   * height. A spacer moves what follows by exactly its height (diff.css keeps
   * margins from collapsing across it), so one pass is enough; the next one
   * only confirms it, or catches what a rounding moved.
   */
  const alignSides = useCallback(() => {
    const left = originalScroll.current;
    const right = modifiedScroll.current;
    const pairs = pairsRef.current;

    if (!originalEditor || !modifiedEditor || !left || !right || pairs.length === 0) {
      return;
    }

    const bottomOf = (element: HTMLElement | undefined, container: HTMLElement) =>
      element ? element.getBoundingClientRect().bottom - container.getBoundingClientRect().top + container.scrollTop : null;

    for (let pass = 0; pass < 4; pass += 1) {
      const leftSpacers = spacersOf(originalEditor);
      const rightSpacers = spacersOf(modifiedEditor);
      const tops = pairs.map(([originalPos, modifiedPos], index): [number | null, number | null] =>
        index === pairs.length - 1
          ? [bottomOf(leftSpacers[index], left), bottomOf(rightSpacers[index], right)]
          : [topOf(originalEditor, left, originalPos), topOf(modifiedEditor, right, modifiedPos)]
      );
      const heights = pairs.map((_, index): [number, number] => [heightOf(leftSpacers[index]), heightOf(rightSpacers[index])]);
      let moved = false;

      alignSpacers(tops, heights).forEach(([leftHeight, rightHeight], index) => {
        for (const [element, height, before] of [
          [leftSpacers[index], leftHeight, heights[index][0]],
          [rightSpacers[index], rightHeight, heights[index][1]]
        ] as const) {
          if (element && Math.abs(height - before) >= 0.5) {
            element.style.height = `${height}px`;
            // A few pixels of hatching read as a stray dashed line.
            element.classList.toggle("rdiff-spacer--filled", height >= MIN_HATCHED_HEIGHT);
            moved = true;
          }
        }
      });

      if (!moved) {
        break;
      }
    }

    pointsRef.current = null;
    measureOverview();
  }, [originalEditor, modifiedEditor, measureOverview]);

  const scheduleAlign = useCallback(() => {
    if (alignFrame.current !== null) {
      return;
    }

    alignFrame.current = window.requestAnimationFrame(() => {
      alignFrame.current = null;
      alignSides();
    });
  }, [alignSides]);

  useEffect(
    () => () => {
      if (alignFrame.current !== null) {
        window.cancelAnimationFrame(alignFrame.current);
        // Cleared too: React runs this cleanup and the effect again in
        // StrictMode, and a stale id would turn away every later request.
        alignFrame.current = null;
      }
    },
    []
  );

  useEffect(() => {
    if (!originalEditor || !modifiedEditor || originalRevision === 0 || modifiedRevision === 0) {
      return;
    }

    try {
      const originalDoc = originalEditor.state.doc;
      const modifiedDoc = modifiedEditor.state.doc;
      const next = computeRenderedDiff(originalDoc, modifiedDoc);
      const pairs: [number, number][] = [
        ...topLevelPairs(originalDoc, modifiedDoc, next.anchors),
        [originalDoc.content.size, modifiedDoc.content.size]
      ];
      pairsRef.current = pairs;
      setCompareDecorations(
        originalEditor,
        buildSideDecorations(originalDoc, next.original, "removed", pairs.map(([pos]) => pos))
      );
      setCompareDecorations(
        modifiedEditor,
        buildSideDecorations(modifiedDoc, next.modified, "added", pairs.map(([, pos]) => pos))
      );
      setResult(next);
      setActiveHunk((index) => (index < next.hunks.length ? index : -1));
    } catch (error) {
      postToHost({ type: "log", message: `Rendered diff: ${String(error)}` });
      setResult(null);
    }

    pointsRef.current = null;
    scheduleAlign();
  }, [originalEditor, modifiedEditor, originalRevision, modifiedRevision, scheduleAlign]);

  // Images and diagrams load late, and the width changes the line breaks:
  // every change of size lines the sides up again. The spacers' own changes
  // land here too and end there, since a second run finds nothing to move.
  useEffect(() => {
    if (!originalEditor || !modifiedEditor) {
      return;
    }

    const observer = new ResizeObserver(() => {
      pointsRef.current = null;
      scheduleAlign();
    });
    observer.observe(originalEditor.view.dom);
    observer.observe(modifiedEditor.view.dom);

    // The window's height changes what share of the pages is on screen.
    if (modifiedScroll.current) {
      observer.observe(modifiedScroll.current);
    }

    return () => observer.disconnect();
  }, [originalEditor, modifiedEditor]);

  const measure = useCallback((): [number, number][] | null => {
    const left = originalScroll.current;
    const right = modifiedScroll.current;

    if (!result || !originalEditor || !modifiedEditor || !left || !right) {
      return null;
    }

    const points: [number, number][] = [[0, 0]];

    for (const [originalPos, modifiedPos] of result.anchors) {
      const a = topOf(originalEditor, left, originalPos);
      const b = topOf(modifiedEditor, right, modifiedPos);
      const last = points[points.length - 1];

      // Only points that move forward on both sides keep the mapping monotonic.
      if (a !== null && b !== null && a > last[0] && b > last[1]) {
        points.push([a, b]);
      }
    }

    points.push([Math.max(left.scrollHeight, points[points.length - 1][0] + 1), Math.max(right.scrollHeight, points[points.length - 1][1] + 1)]);
    return points;
  }, [result, originalEditor, modifiedEditor]);

  const follow = useCallback(
    (side: SideName) => {
      const now = performance.now();
      const leader = leaderRef.current;

      if (now < pinnedUntilRef.current) {
        return;
      }

      if (leader && leader.side !== side && now < leader.until) {
        return;
      }

      leaderRef.current = { side, until: now + 120 };
      const source = side === "original" ? originalScroll.current : modifiedScroll.current;
      const target = side === "original" ? modifiedScroll.current : originalScroll.current;

      if (!source || !target) {
        return;
      }

      pointsRef.current ??= measure();
      const points = pointsRef.current;

      if (!points) {
        return;
      }

      const sourceOffset = source.clientHeight * ALIGN_SHARE;
      const targetOffset = target.clientHeight * ALIGN_SHARE;
      const mapped = interpolate(points, source.scrollTop + sourceOffset, side === "original" ? 0 : 1);
      target.scrollTop = mapped - targetOffset;
    },
    [measure]
  );

  /**
   * The ruler scrolls like VS Code's: a click centres the screen on that
   * point, a drag moves the slider. The right side scrolls, the left follows.
   */
  const scrollFromRuler = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = overviewTrack.current;
    const container = modifiedScroll.current;

    if (!track || !container || dragOffset.current === null) {
      return;
    }

    const rect = track.getBoundingClientRect();
    container.scrollTop = ((event.clientY - rect.top - dragOffset.current) / rect.height) * container.scrollHeight;
  };

  const handleRulerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const slider = overviewSlider.current;

    if (event.button !== 0 || !slider) {
      return;
    }

    const sliderRect = slider.getBoundingClientRect();
    const onSlider = event.clientY >= sliderRect.top && event.clientY <= sliderRect.bottom;
    dragOffset.current = onSlider ? event.clientY - sliderRect.top : sliderRect.height / 2;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    scrollFromRuler(event);
  };

  const handleRulerUp = () => {
    dragOffset.current = null;
  };

  const jumpTo = (index: number) => {
    pinnedUntilRef.current = performance.now() + 200;
    leaderRef.current = null;

    for (const container of [originalScroll.current, modifiedScroll.current]) {
      const element = container?.querySelector(`[${HUNK_ATTRIBUTE}="${index}"]`);

      if (container && element instanceof HTMLElement) {
        const top = element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
        container.scrollTop = top - container.clientHeight * ALIGN_SHARE;
      }
    }

    setActiveHunk(index);
  };

  const hunkCount = result?.hunks.length ?? 0;

  const step = (delta: 1 | -1) => {
    if (hunkCount === 0) {
      return;
    }

    jumpTo(activeHunk === -1 ? (delta === 1 ? 0 : hunkCount - 1) : (activeHunk + delta + hunkCount) % hunkCount);
  };

  // A link opens in the browser; nothing navigates the webview itself.
  const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement | null)?.closest("a[href]");

    if (!anchor) {
      return;
    }

    event.preventDefault();
    const href = anchor.getAttribute("href") ?? "";

    if (/^(https?:|mailto:)/i.test(href)) {
      postToHost({ type: "openExternal", url: href });
    }
  };

  const fileContext = useMemo(
    () => ({ folderPath: init.folderPath, filePath: init.filePath, onEditDrawing: null, onDrawOnImage: null }),
    [init.folderPath, init.filePath]
  );

  const shellStyle = (viewFontSizePt !== null ? { "--document-font-scale": getZenFontScale(viewFontSizePt) } : {}) as CSSProperties;

  const column = (side: SideName, editor: Editor | null, label: string) => (
    <section className="rdiff__side" aria-label={label}>
      <div className={`rdiff__label rdiff__label--${side}`} title={label}>
        {label}
      </div>
      <div
        className="scroll-area rdiff__scroll"
        ref={side === "original" ? originalScroll : modifiedScroll}
        onScroll={() => {
          follow(side);
          placeSlider();
        }}
        data-testid={`rdiff-${side}`}
      >
        <EditorContent editor={editor} className="rdiff__content" onClick={handleClick} />
      </div>
    </section>
  );

  return (
    <main className="app-shell vscode-shell rdiff" style={shellStyle}>
      <div className="rdiff__bar" aria-live="polite">
        <span className="rdiff__count">
          {hunkCount === 0 ? t("compare.noDifferences") : t("compare.differences", { count: hunkCount })}
        </span>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={hunkCount === 0}
          aria-label={t("compare.previous")}
          title={t("compare.previous")}
          onClick={() => step(-1)}
        >
          <ChevronUp />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={hunkCount === 0}
          aria-label={t("compare.next")}
          title={t("compare.next")}
          onClick={() => step(1)}
        >
          <ChevronDown />
        </Button>
      </div>
      <EditorFileContext.Provider value={fileContext}>
        <div className="rdiff__columns">
          {column("original", originalEditor, diff.originalLabel)}
          {column("modified", modifiedEditor, diff.modifiedLabel)}
          {/* Where the changes are on the whole page; the buttons above are the keyboard's way there. */}
          <div className="rdiff__overview" aria-hidden="true">
            <div className="rdiff__label rdiff__overview-head" />
            <div
              className="rdiff__overview-track"
              ref={overviewTrack}
              onPointerDown={handleRulerDown}
              onPointerMove={scrollFromRuler}
              onPointerUp={handleRulerUp}
              onPointerCancel={handleRulerUp}
            >
              {(["original", "modified"] as const).map((side) =>
                overview[side].map((mark, index) => (
                  <div
                    key={`${side}-${index}`}
                    className={`rdiff__overview-mark rdiff__overview-mark--${side}`}
                    style={{ top: `${mark.top * 100}%`, height: `${mark.height * 100}%` }}
                  />
                ))
              )}
              <div className="rdiff__overview-slider" ref={overviewSlider} />
            </div>
          </div>
        </div>
      </EditorFileContext.Provider>
    </main>
  );
}
