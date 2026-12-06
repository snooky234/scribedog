import { Link } from "@tiptap/extension-link";
import type { Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";

import { AiDiffWidget } from "@/lib/aiDiffWidget";
import { AiStreamWidget } from "@/lib/aiStreamWidget";
import { AiSuggestionWidget } from "@/lib/aiSuggestionWidget";
import { BlockGutter } from "@/lib/editor/blockGutter";
import { CodeBlockLinks } from "@/lib/editor/codeBlockLinks";
import { CompareHighlight } from "@/lib/editor/compareHighlight";
import { IconGlyphs } from "@/lib/editor/iconGlyphs";
import { HeadingFold } from "@/lib/editor/headingFold";
import { HeadingNumbering } from "@/lib/editor/headingNumbering";
import { HtmlLayout } from "@/lib/editor/htmlLayout";
import { InactiveSelection } from "@/lib/inactiveSelection";
import { OutlineHighlight } from "@/lib/editor/outlineHighlight";
import { PageLines } from "@/lib/editor/pageLines";
import { Placemarks } from "@/lib/editor/placemarkPlugin";
import { TableGrips } from "@/lib/editor/tableGrips";
import { TableWidthOverrides } from "@/lib/editor/tableWidthOverride";
import { SearchHighlight } from "@/lib/searchHighlight";
import { VoiceInsertWidget } from "@/lib/voiceInsertWidget";

import { Callout } from "./callout";
import { CodeBlock } from "./codeBlock";
import { DetailsExtensions } from "./details";
import { EndGapCursor } from "./endGapCursor";
import { Highlight } from "./highlight";
import { HtmlBlock } from "./htmlBlock";
import { EditorImage } from "./image";
import { ListBackspace } from "./listBackspace";
import { ListItem } from "./listItem";
import { BulletList, OrderedList } from "./lists";
import { PageBreak } from "./pageBreak";
import { Heading, Paragraph, Reminders } from "./reminder";
import { SourcePreservation } from "./sourcePreservation";
import { HardBreak, Table, TableCell, TableHeader, TableRow } from "./table";
import { TaskItem, TaskList, TaskListMarkdown } from "./taskList";
import { Text } from "./text";
import { TrailingNode } from "./trailingNode";
import { Underline } from "./underline";

// Everything that defines the document model itself, in the order TipTap loads
// them — shared with the read-only AI preview so a proposal renders there
// exactly as it will look once accepted.
function buildContentExtensions(): Extensions {
  return [
    // The hard break and the table are the local variants: they serialize a
    // cell (lists included) without ever falling back to tiptap-markdown's
    // "[table]" placeholder, and read its lists back (table.ts).
    // StarterKit 3 brings its own Link and Underline. Left on, its Link keeps
    // openOnClick and opens every link in a new browser tab next to the
    // editor's own click handling (in the desktop webview that window.open
    // goes nowhere, in the browser it opens a note's relative path as a URL).
    StarterKit.configure({
      codeBlock: false,
      hardBreak: false,
      heading: false,
      link: false,
      // Replaced below: an item may start with an image (listItem.ts).
      listItem: false,
      // Replaced below: toggled in a section's title, they turn the section
      // into a collapsible item (lists.ts).
      bulletList: false,
      orderedList: false,
      paragraph: false,
      text: false,
      // Replaced below: the paragraph it adds to a freshly opened note is
      // not an undo step (trailingNode.ts).
      trailingNode: false,
      underline: false
    }),
    TrailingNode,
    // Replaces StarterKit's text node: tiptap-markdown's serializer for it
    // would escape "<" and ">" into entities on every save (text.ts).
    Text,
    // Paragraph and heading carry a block's reminder (reminder.ts).
    Paragraph,
    Heading,
    CodeBlock,
    BulletList,
    OrderedList,
    ListItem,
    ListBackspace,
    HardBreak,
    Callout,
    // Expandable sections, <details>/<summary> on disk (details.ts).
    DetailsExtensions,
    PageBreak,
    // A section of raw HTML, kept as its source and shown rendered while the
    // setting is on (htmlBlock.ts).
    HtmlBlock,
    // Centring between <div align="center"> and </div>, rows of badges: a
    // view of the document only (htmlLayout.ts).
    HtmlLayout,
    TaskList,
    TaskItem.configure({ nested: true }),
    TaskListMarkdown,
    Underline,
    Highlight,
    // A table can be selected as a whole (the grip in its corner,
    // tableGrips.ts); without this prosemirror-tables turns that selection
    // into a selection of every cell, which Alt+Shift+Up/Down would read
    // as "move the row".
    Table.configure({ resizable: true, allowTableNodeSelection: true }),
    TableRow,
    TableHeader,
    TableCell,
    Link.configure({
      autolink: false,
      linkOnPaste: false,
      openOnClick: false
    }),
    // html: false — raw HTML in a note is never parsed into the document:
    // nodes it has no schema for would be unwrapped and lost on save. It
    // stays visible text, or becomes an htmlBlock holding its source; the
    // price is the placeholder fallback the table serializer works around.
    Markdown.configure({
      html: false,
      breaks: true
    })
  ];
}

// The complete extension set of the editor. The widgets at the end (AI
// stream/diff/suggestion, voice insert, search highlight, code block links,
// table grips, inactive selection, page lines) are decoration-only and don't affect serialization. EditorImage lives here
// rather than in the content set: its NodeView resolves vault-relative paths
// into blob URLs, which only makes sense for a document that is actually open.
export function buildEditorExtensions(): Extensions {
  return [
    ...buildContentExtensions(),
    EditorImage,
    // Blocks nobody edited are written back in their source text
    // (lib/editor/sourcePreservation.ts).
    SourcePreservation,
    // A caret below an image that ends a list item (endGapCursor.ts).
    EndGapCursor,
    AiStreamWidget,
    VoiceInsertWidget,
    AiDiffWidget,
    AiSuggestionWidget,
    SearchHighlight,
    CodeBlockLinks,
    IconGlyphs,
    OutlineHighlight,
    HeadingNumbering,
    // Folding a heading's section, a view state only (headingFold.ts).
    HeadingFold,
    // A table's own width over the app-wide setting, a view state only
    // (tableWidthOverride.ts).
    TableWidthOverrides,
    TableGrips,
    InactiveSelection,
    PageLines,
    BlockGutter,
    Placemarks,
    Reminders
  ];
}

// Extension set of the AI proposal preview (AiDiffResultView). Without the
// table and callout nodes in this schema, a proposed table renders there as
// literal pipe text no matter how well-formed its Markdown is.
export function buildPreviewExtensions(): Extensions {
  return buildContentExtensions();
}

// Extension set of the read-only note beside the editor ("Open as reference"). A
// real note of the vault, so its images resolve like the editor's (the pane
// provides the EditorFileContext); everything that edits stays out.
export function buildCompareExtensions(): Extensions {
  return [...buildContentExtensions(), EditorImage, CodeBlockLinks.configure({ editHint: false }), IconGlyphs, CompareHighlight];
}
