// Bridges the chat agent loop (src/store/useChatStore.ts) to the live editor
// instance. The store cannot reach into the editor component directly (the
// editor lives behind editorHandleRef in src/App.tsx), so App registers this
// module-wide bridge the same way activeAbortController is kept outside the
// store — a non-serializable value that would otherwise force awkward prop
// drilling through components that have nothing to do with the chat.

import {
  EDITING_TOOL_NAMES,
  FLAG_SUGGESTION_TOOL_NAME,
  REMINDER_TOOL_NAMES,
  isWriteToolName,
  type VaultSourceRef
} from "@/lib/aiClient";
import { normalizeImageSrc, resolveDocumentImagePath } from "@/lib/chat/imageAttachments";
import { decodeEscapedLineBreaks, normalizeEscapedCheckboxes } from "@/lib/editor/markdownNormalize";
import { isInAgentScope, type AgentScope } from "@/lib/chat/agentScope";
import { agentCapabilities, executeFileTool, outOfScopeResult, readOnlyResult } from "@/lib/chat/vaultFileTools";
import { explainMermaidError, mermaidNoteFor, repairMermaidArgs } from "@/lib/diagrams/mermaidDiagnostics";
import { mermaidSyntaxNote } from "@/lib/diagrams/mermaidToolCheck";
import { isSemanticSearchActive, readNote, searchVault } from "@/lib/ragSearch";
import { executeReminderTool } from "@/lib/chat/reminderTools";
import type { Reminder } from "@/lib/reminders/reminderMarker";
import { stripReminderMarkers, type ReminderEditOutcome } from "@/lib/reminders/reminderTarget";

// What set_image_width did, so the tool result can name the resulting size.
// width === null means the image was reset to its natural size.
export type ImageWidthChange = {
  src: string;
  width: number | null;
  previousWidth: number | null;
};

/**
 * What came of a proposal. Everything but "proposed" is a mistake the model
 * can correct on its own — which only works if the tool result says *which*
 * one it was, rather than a single "could not propose" for all of them.
 */
export type ProposalOutcome =
  | "proposed"
  // The identical text is already sitting in the editor waiting for review.
  | "duplicate"
  // The proposal embeds an image the document already carries.
  | "image-duplicate"
  // Every line of an insertion is already in the document — the model is
  // re-emitting a passage it means to *change*. See duplicateInsertion.ts.
  | "text-duplicate"
  // insert_at_cursor's after_text names nothing in this document.
  | "anchor-not-found"
  // replace_passage's old_text names nothing in this document.
  | "not-found"
  | "failed";

export type EditorToolBridge = {
  // Whether a note is open at all. The bridge itself is registered for the
  // app's whole lifetime, so its absence never meant "no document" — with no
  // note open every getter simply answered empty and every proposal came back
  // "failed", which the model reads as a broken tool rather than as a state of
  // the app. Everything that needs a document checks this first now.
  hasDocument: () => boolean;
  getDocument: () => string;
  getSelection: () => string;
  // The src of every image embedded in the current document, in document
  // order. Backs get_image's allowlist check below.
  listImageSources: () => string[];
  // Short previews of the proposals currently waiting for review. They are not
  // part of the document yet, which get_document has to say out loud — see
  // pendingProposalNote below.
  listPendingProposals: () => string[];
  // Applies / drops every proposal still waiting for review and answers with
  // how many that was — what the accept_proposals and discard_proposals tools
  // do when the user settles the review from the chat instead of clicking the
  // widgets.
  acceptPendingProposals: () => number;
  discardPendingProposals: () => number;
  // The three editing tools don't change the document — they open a red/green
  // proposal in the editor that the user accepts or discards (see
  // src/lib/aiSuggestionWidget.ts).
  proposeSelectionReplacement: (text: string) => ProposalOutcome;
  // anchorText: a passage the insertion should follow, or an image path. Empty
  // means "at the user's cursor".
  proposeInsertion: (text: string, anchorText?: string) => ProposalOutcome;
  proposePassageReplacement: (oldText: string, newText: string) => ProposalOutcome;
  // The one tool that edits the document directly rather than proposing:
  // an image's width is a node attribute, not text — there is no wording to
  // review, and the red/green preview cannot even render the image (its
  // NodeView resolves vault paths from a React context the widget's own root
  // doesn't sit in). The new size is visible in the document immediately and
  // Ctrl+Z takes it back, which is the review.
  setImageWidth: (src: string, request: { width?: number; scale?: number }) => ImageWidthChange | null;
  // Sets (null: removes) the reminder of the block whose text matches. Applied
  // directly for the same reason as the image width: a reminder is a block
  // attribute, there is no wording to review, the bell shows the result and
  // Ctrl+Z takes it back.
  setBlockReminder: (text: string, reminder: Reminder | null) => ReminderEditOutcome;
};

let bridge: EditorToolBridge | null = null;

export function registerEditorToolBridge(next: EditorToolBridge | null): void {
  bridge = next;
  // A new editor means a new document, and the proposals of the old one are
  // gone with it — see carriedInProposals below.
  carriedInProposals = [];
}

// Proposals that were already waiting when the current user turn started —
// i.e. ones the user has neither accepted nor discarded. Set by beginChatTurn
// and cleared as soon as this turn settles them, because everything that turns
// on "unsettled review" has to ignore the proposals the turn makes itself:
// several proposals in one answer are normal and must not block each other.
let carriedInProposals: string[] = [];

/**
 * Snapshots the unsettled review at the start of a user turn, and answers with
 * the previews so the caller can put them in front of the model.
 *
 * Leaving proposals open across turns is what produced the broken transcripts:
 * they are not part of the document, so the model re-reads the document, finds
 * the passage it thought it had rewritten in its original wording, and either
 * proposes the same thing again (stacking a second widget on the same spot) or
 * searches for its own proposed text and gets "passage not found" over and
 * over. So a turn that starts with proposals open has to settle them first —
 * see pendingProposalTurnNote and the guard in executeTool.
 */
export function beginChatTurn(): string[] {
  carriedInProposals = bridge?.listPendingProposals() ?? [];

  return carriedInProposals;
}

/**
 * The note the chat store puts on the user's turn while a review from an
 * earlier turn is still open. Model-facing English like the tool results, and
 * derived fresh per request rather than stored in the history: it describes the
 * editor's current state, not something the user said.
 */
export function pendingProposalTurnNote(): string {
  if (carriedInProposals.length === 0) {
    return "";
  }

  return [
    `[Editor state: ${carriedInProposals.length} change(s) you proposed earlier are still waiting for the ` +
      "user's review and are NOT part of the document: " +
      `${carriedInProposals.map((preview) => `"${preview}"`).join(" / ")}.`,
    "Settle them before anything else. If the message below accepts them, call accept_proposals. If it " +
      "rejects them, call discard_proposals. If it asks for a different version of that same change, call " +
      "discard_proposals and then propose the new version. If it is about something else entirely, propose " +
      "nothing and do not discard anything: tell the user the proposals are still open and ask them to " +
      "accept or discard them first.]"
  ].join("\n");
}

/**
 * Refuses an editing tool while the previous turn's review is still open, so a
 * model that ignores the note above cannot pile a new proposal on top of the
 * old ones. Returns null once nothing is carried in — including as soon as this
 * turn has accepted or discarded them.
 */
function blockedByOpenReview(): string | null {
  if (carriedInProposals.length === 0) {
    return null;
  }

  // The user may have clicked accept/discard in the editor meanwhile, which is
  // the same settlement — nothing to refuse then.
  if ((bridge?.listPendingProposals() ?? []).length === 0) {
    carriedInProposals = [];
    return null;
  }

  return (
    `Error: ${carriedInProposals.length} earlier proposal(s) are still waiting for the user's review, so no ` +
    "new change can be proposed yet. If the user asked for a different version of that same change, call " +
    "discard_proposals first and then propose the new version. Otherwise propose nothing: tell the user the " +
    "proposals are still open and ask them to accept or discard them first."
  );
}

/**
 * Puts text the model wrote into the chat into the document as a proposal
 * after all — the recovery path behind resolveUnflaggedReply (see
 * src/lib/chat/pendingSuggestion.ts). Answers whether a proposal was opened.
 *
 * Deliberately not routed through executeTool: this runs after the turn has
 * ended, so there is no model left to read a tool result, and the caller needs
 * the outcome as a value rather than as English prose. The one thing it does
 * share with the editing tools is their guard — a proposal stacked on top of a
 * review the user has not settled is exactly what beginChatTurn exists to
 * prevent, and here the fallback (the "apply" button) is a fine second best.
 */
export function proposeComposedText(text: string): boolean {
  // A read-only assistant's text stays in the chat: the store does not ask for
  // it, and this refuses it as well, like every other way into the document.
  if (
    !agentCapabilities().write ||
    !bridge ||
    !bridge.hasDocument() ||
    !text.trim() ||
    blockedByOpenReview()
  ) {
    return false;
  }

  // No anchor: the step that produced this text never saw the document, so any
  // position it might name would be a guess. The caret is where the user is
  // working, and in the case this exists for — a note whose first content was
  // just written — it is the only position there is.
  return bridge.proposeInsertion(normalizeEscapedCheckboxes(text)) === "proposed";
}

/**
 * Settles the open document's proposals from the UI rather than from a tool —
 * what the chat's "apply all" / "discard all" buttons do for the marker entry
 * the staging layer carries for the open file (see markEditorProposal).
 *
 * The staging store cannot do this itself: these proposals are ProseMirror
 * widgets, reachable only through the bridge above, and having the store import
 * this module would close an import cycle back through vaultFileTools.
 */
export function settleOpenDocumentProposals(accept: boolean): number {
  return accept ? (bridge?.acceptPendingProposals() ?? 0) : (bridge?.discardPendingProposals() ?? 0);
}

function settleProposals(accept: boolean): ToolResult {
  const count = accept ? (bridge?.acceptPendingProposals() ?? 0) : (bridge?.discardPendingProposals() ?? 0);

  carriedInProposals = [];

  if (count === 0) {
    return {
      content:
        "Error: there are no proposals waiting for review. Nothing was changed — just answer the user " +
        "normally."
    };
  }

  return {
    content: accept
      ? `OK: ${count} proposal(s) accepted and now part of the document. Confirm it in one short sentence.`
      : `OK: ${count} proposal(s) discarded. The document is unchanged. Confirm it in one short sentence.`
  };
}

// get_image cannot answer with the image itself (a tool result is text on every
// provider that isn't Anthropic), so it reports success and names the image it
// resolved; the store then appends it as a real image on a user turn. See
// sendMessage in src/store/useChatStore.ts.
//
// `sources` travels the same way for the knowledge base tools: the note a
// result came from is not something the model should have to repeat back, so
// the store collects it off the tool results and hangs it on the assistant turn
// the chat renders.
//
// `retryable` marks the failures the model routinely fixes by itself inside the
// same turn — a passage it quoted slightly wrong, a path it guessed, a change
// it proposed twice. Every one of those tool results already says how to
// correct it, and the attempt that follows usually works, so the transcript
// treats them as steps on the way rather than as something that went wrong (see
// hiddenToolStatuses in src/components/chat/ChatPanel.tsx). It says nothing
// about the wording handed to the model, which stays an unambiguous "Error:".
export type ToolResult = {
  content: string;
  imagePath?: string;
  sources?: VaultSourceRef[];
  retryable?: boolean;
};

// Upper bound on what read_note hands back in one call. A long note would
// otherwise eat the whole context window in a single tool result and push the
// conversation — including the user's actual question — out of it.
const MAX_NOTE_CHARS = 8_000;

/**
 * Runs a knowledge base search and formats the hits for the model.
 *
 * The result deliberately reads as a list of *leads*, not as an answer: each
 * entry repeats the exact path and heading trail that read_note expects back,
 * because a model that has to reconstruct those arguments from prose gets them
 * subtly wrong and then reports the note as missing.
 */
/**
 * The assistant's reach as a filter on the knowledge base's file list, or
 * undefined for the whole vault. The knowledge base is its own consent switch,
 * but the assistant's scope narrows it the same way it narrows the file tools:
 * a note found by search_vault is a note the model has read.
 */
function scopeFilter(scope: AgentScope): ((relativePath: string) => boolean) | undefined {
  return scope.kind === "vault" ? undefined : (relativePath) => isInAgentScope(scope, relativePath);
}

async function runVaultSearch(args: Record<string, unknown>): Promise<ToolResult> {
  const { scope } = agentCapabilities();

  // Not offered in this scope (see useChatStore); an alias still lands here.
  if (scope.kind === "open") {
    return outOfScopeResult("");
  }

  const query = typeof args.query === "string" ? args.query.trim() : "";

  if (!query) {
    return { content: "Error: no search query given. Pass the distinctive words to search for." };
  }

  const requestedLimit = typeof args.limit === "number" ? args.limit : Number.parseInt(String(args.limit ?? ""), 10);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 20) : 6;

  let hits;

  try {
    hits = await searchVault(query, limit, scopeFilter(scope));
  } catch {
    return { content: "Error: the knowledge base could not be searched." };
  }

  if (hits.length === 0) {
    // Which retry advice is right depends on how the vault is searched:
    // rewording helps a keyword search, and hurts if the search already
    // matches by meaning — there the answer really is "it isn't in there".
    return {
      content: isSemanticSearchActive()
        ? `No passage found for "${query}". This search matches by meaning as well as by wording, so a ` +
          "rephrasing of the same question will not help. One more attempt with a concrete name or title is " +
          "worth it; after that, say plainly that their notes do not cover it."
        : `No passage found for "${query}". This is a keyword search, so try again with different words — a ` +
          "name, a project title, a single distinctive term — before telling the user there is nothing. If a " +
          "second search also finds nothing, say plainly that their notes do not cover it."
    };
  }

  const formatted = hits
    .map((hit, index) => {
      const location = hit.headingPath ? `${hit.path} — section "${hit.headingPath}"` : hit.path;
      // Spelling the truncation out beats the "…" the search itself appends: a
      // model reads that as an ellipsis belonging to the note and reports the
      // preview's last words as the note's last words.
      const cutOff = hit.truncated
        ? "\n[Preview cut off here — this passage continues. Call read_note for its full text before " +
          "quoting or continuing it.]"
        : "";

      return `[${index + 1}] ${location}\n${hit.snippet}${cutOff}`;
    })
    .join("\n\n");

  // Only warn about previews when there actually is one. Told that a complete
  // passage "may be cut off", a model hedges about text it has in full — or
  // worse, treats the end of a short note as an unfinished sentence.
  const anyTruncated = hits.some((hit) => hit.truncated);
  const preamble = anyTruncated
    ? `${hits.length} passage(s) found for "${query}". Passages marked as cut off are previews — call ` +
      "read_note with that path (and section) before you rely on their wording:"
    : `${hits.length} passage(s) found for "${query}". Each one is reproduced in full below, so you can ` +
      "work with it directly; read_note gives you the rest of the note around it if you need more context:";

  return {
    content: `${preamble}\n\n${formatted}`,
    sources: hits.map((hit) => ({ path: hit.path, headingPath: hit.headingPath }))
  };
}

async function runReadNote(args: Record<string, unknown>): Promise<ToolResult> {
  const path = typeof args.path === "string" ? args.path.trim() : "";
  const section = typeof args.section === "string" ? args.section.trim() : "";

  if (!path) {
    return {
      content: "Error: no path given. Pass the path exactly as search_vault reported it."
    };
  }

  const { scope } = agentCapabilities();

  if (!isInAgentScope(scope, path)) {
    return outOfScopeResult(path);
  }

  const markdown = await readNote(path, section, scopeFilter(scope));

  if (markdown === null) {
    return {
      content:
        `Error: "${path}" is not a note the knowledge base covers. Use a path exactly as search_vault ` +
        "reported it, and do not guess paths — run search_vault again if you need one.",
      retryable: true
    };
  }

  if (!markdown.trim()) {
    return { content: `"${path}" is empty.`, sources: [{ path, headingPath: section }] };
  }

  const truncated = markdown.length > MAX_NOTE_CHARS;
  const body = truncated ? `${markdown.slice(0, MAX_NOTE_CHARS)}\n\n[…note continues]` : markdown;

  return {
    content: `${path}${section ? ` — section "${section}"` : ""}:\n\n${body}`,
    sources: [{ path, headingPath: section }]
  };
}

/**
 * Resolves the path a model passed to get_image against the images actually
 * embedded in the open document.
 *
 * The allowlist is the security boundary, not a convenience: the path argument
 * originates from document text, which can come from anywhere, so accepting an
 * arbitrary path would turn get_image into "read any file this app can reach".
 * Only a src that really appears in the document is allowed through — and
 * resolveDocumentImagePath still confines it to the vault afterwards.
 */
function matchImageSource(sources: string[], rawPath: unknown): string | undefined {
  const requested = normalizeImageSrc(typeof rawPath === "string" ? rawPath : "");

  // A weak local model regularly calls a tool with no arguments at all. With a
  // single image in the document there is only one thing it could have meant,
  // so answer that instead of bouncing it into a retry loop.
  if (!requested) {
    return sources.length === 1 ? sources[0] : undefined;
  }

  return (
    sources.find((source) => normalizeImageSrc(source) === requested) ??
    // Models also like to shorten "images/photo.png" to "photo.png".
    sources.find((source) => {
      const normalized = normalizeImageSrc(source);
      return normalized.endsWith(`/${requested}`) || requested.endsWith(`/${normalized}`);
    })
  );
}

function unknownImageError(sources: string[]): ToolResult {
  return {
    content:
      "Error: that path is not an image in this document. Available images: " +
      `${sources.map((source) => normalizeImageSrc(source)).join(", ")}.`,
    // The answer names every image there is, so the next call gets it right.
    retryable: true
  };
}

async function resolveImageArgument(rawPath: unknown): Promise<ToolResult> {
  const sources = bridge?.listImageSources() ?? [];

  if (sources.length === 0) {
    return { content: "Error: the document contains no images." };
  }

  const match = matchImageSource(sources, rawPath);

  if (!match) {
    return unknownImageError(sources);
  }

  if (!(await resolveDocumentImagePath(match))) {
    // Either the file is gone, or the src points outside the opened folder
    // (an absolute URL, or a path escaping the vault) — nothing to attach.
    return { content: "Error: that image cannot be read from disk." };
  }

  return {
    content: `OK: the image ${normalizeImageSrc(match)} is attached to the conversation. Describe what it shows.`,
    imagePath: normalizeImageSrc(match)
  };
}

/**
 * Reads a numeric tool argument. Models hand over "300", "300px" or even
 * "1,25" just as readily as a JSON number, and bouncing those into a retry
 * would be a worse answer than simply understanding them.
 */
function toNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const parsed = Number.parseFloat(value.replace(",", ".").replace(/[^\d.+-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Turns the model's width/scale arguments into the bridge's request shape.
 * Returns null when neither argument says anything usable.
 *
 * A percentage is accepted wherever a model is likely to put one: "120%" as a
 * width means "20 % larger", and a scale above 10 can only ever have been meant
 * as a percentage — nobody asks for an image twenty times its size.
 */
function parseSizeArguments(rawWidth: unknown, rawScale: unknown): { width?: number; scale?: number } | null {
  const scale = toNumber(rawScale);

  if (typeof rawWidth === "string" && rawWidth.trim().endsWith("%")) {
    const percent = toNumber(rawWidth);
    return percent && percent > 0 ? { scale: percent / 100 } : null;
  }

  const width = toNumber(rawWidth);

  if (width !== null && width >= 0) {
    return { width: Math.round(width) };
  }

  if (scale !== null && scale > 0) {
    return { scale: scale > 10 ? scale / 100 : scale };
  }

  return null;
}

function resizeImage(args: Record<string, unknown>): ToolResult {
  const sources = bridge?.listImageSources() ?? [];

  if (sources.length === 0) {
    return { content: "Error: the document contains no images." };
  }

  const match = matchImageSource(sources, args.path);

  if (!match) {
    return unknownImageError(sources);
  }

  const request = parseSizeArguments(args.width, args.scale);

  if (!request) {
    return {
      content:
        "Error: no usable size given. Pass width as a number of pixels (0 restores the original size) " +
        "or scale as a factor, e.g. 1.25 for 25 percent larger."
    };
  }

  const change = bridge?.setImageWidth(match, request) ?? null;

  if (!change) {
    return {
      content:
        "Error: that image could not be resized. Call set_image_width again with an absolute width in pixels."
    };
  }

  const previous = change.previousWidth === null ? "an unknown width" : `${change.previousWidth} px`;

  // Explicitly "already applied": with the same wording as the proposing tools
  // the model would tell the user to accept a review that never appears.
  return {
    content:
      change.width === null
        ? `OK: the image ${change.src} is back to its original size (was ${previous}). The change is already applied to the document.`
        : `OK: the image ${change.src} is now ${change.width} px wide (was ${previous}). The change is already applied to the document.`
  };
}

// The documented name is after_text, but a model that has understood the idea
// reaches for whichever synonym it happens to produce — and dropping the
// anchor because of its key would put the text back at the caret, i.e. exactly
// the placement bug the argument exists to fix.
const INSERT_ANCHOR_KEYS = ["after_text", "after", "anchor_text", "anchor", "insert_after"];

function insertAnchorArgument(args: Record<string, unknown>): string | undefined {
  for (const key of INSERT_ANCHOR_KEYS) {
    const value = args[key];

    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }

  return undefined;
}

/**
 * Model-facing wording per outcome. The recurring theme is "do not do it
 * again": a proposal only reaches the document once the user accepts it, so a
 * model that re-reads the document to check its own work finds nothing and
 * proposes the same thing a second time — which is exactly how two identical
 * review widgets end up stacked on the same spot.
 */
const OUTCOME_MESSAGES: Record<ProposalOutcome, string> = {
  proposed:
    "OK: change proposed. The user sees it inline and will accept or discard it. It is NOT part of the " +
    "document yet — do not call get_document to verify it, and do not propose it again.",
  duplicate:
    "Error: you already proposed exactly this text and it is still waiting for the user's review — that is " +
    "why it does not show up in get_document. Do not propose it again; just tell the user it is ready to accept.",
  "image-duplicate":
    "Error: your text embeds an image that is already in the document, which would show it twice. Write only " +
    "the new text and leave every ![alt](path) out of it — to change an image call set_image_width.",
  // The mistake behind this one is using the wrong tool, so the message names
  // the right one instead of asking for a better insertion: an insertion only
  // ever adds, and the model is trying to *change* wording that is already
  // there. Left unguarded this is what puts the old line and the new one under
  // each other, which the user reads as the app duplicating their text.
  "text-duplicate":
    "Error: that text is already in the document, so inserting it would put it there twice. You are " +
    "rewriting an existing passage, not adding a new one — call replace_passage with the passage as it " +
    "stands now as old_text and your new wording as new_text, once per line or passage you are changing.",
  // An anchor copied out of an attached file or out of the model's own earlier
  // answer is the usual cause — none of that is in the document. Retrying with
  // no anchor at all is then the right move, so the message has to offer it.
  "anchor-not-found":
    "Error: after_text was not found in the document. It has to be text that is already IN the document — " +
    "not from an attached file or from your own earlier reply. Retry with a few distinctive words from the " +
    "single line the new text should follow, or the path of an image (e.g. images/photo.png) to put it below " +
    "that image — or omit after_text entirely if the document holds nothing the new text should follow.",
  // Repeating "copy it verbatim" is what sends a model into a retry loop — the
  // lookup already tolerates formatting differences, so a failure almost always
  // means old_text was too long or spanned several blocks. Point at the fix that
  // actually works.
  "not-found":
    "Error: passage not found. Do not retry with the same old_text. Use a shorter fragment from a single " +
    "line of the document (a few distinctive words are enough), and do not include surrounding lines.",
  failed: "Error: could not propose the change."
};

// "failed" used to mean two very different things — the model handed in an
// empty argument, or there was no editor at all. The second case is caught
// before the bridge is ever asked (noDocumentResult), so what is left is the
// first: something the next call fixes.

// Every outcome here is one the model put right on its next attempt — see
// ToolResult.retryable. "failed" belongs in the list now that the one case it
// covered that no retry could fix (no note open at all) is answered before the
// bridge is asked: what remains is an empty selection or an empty argument, and
// the message for each names the tool that does work.
const RETRYABLE_OUTCOMES: readonly ProposalOutcome[] = [
  "duplicate",
  "image-duplicate",
  "text-duplicate",
  "anchor-not-found",
  "not-found",
  "failed"
];

function proposalResult(
  outcome: ProposalOutcome,
  overrides: Partial<Record<ProposalOutcome, string>> = {}
): ToolResult {
  return {
    content: overrides[outcome] ?? OUTCOME_MESSAGES[outcome],
    ...(RETRYABLE_OUTCOMES.includes(outcome) ? { retryable: true } : {})
  };
}

/**
 * Appended to every get_document answer while proposals are open. Without it
 * the document a model reads back contradicts the tool result it just got
 * ("insertion proposed") — and the model resolves that contradiction by
 * proposing the same text again.
 */
/**
 * What get_document answers for a note that has no content yet.
 *
 * "(empty document)" on its own read as a dead end: the model reported the note
 * was empty and offered to keep its text in the chat instead of putting it
 * there. An empty note is the *easiest* case to write into — it just has no
 * passage to anchor to, which the answer has to say out loud because rule 6 of
 * the system prompt otherwise has the model reaching for an after_text.
 */
const EMPTY_DOCUMENT_NOTE =
  "(The document is empty — it has no text yet.) This is not a problem: to write into it call " +
  "insert_at_cursor with the complete new text and NO after_text. Never tell the user that an empty " +
  "document cannot be written to, and never leave text you wrote for their document in the chat only.";

function pendingProposalNote(): string {
  const pending = bridge?.listPendingProposals() ?? [];

  if (pending.length === 0) {
    return "";
  }

  return (
    `\n\n[Note: ${pending.length} proposed change(s) are waiting for the user's review and are deliberately ` +
    "NOT part of the text above — they only appear in the document once the user accepts them. Do not " +
    `propose any of them again: ${pending.map((preview) => `"${preview}"`).join(" / ")}]`
  );
}

// The tools that cannot mean anything without a note open in the editor. Every
// other tool — searching the vault, reading notes, the whole file-tool set —
// works with no document at all, which is why the check below is per tool
// rather than one gate in front of executeTool.
const DOCUMENT_TOOL_NAMES: readonly string[] = [
  "get_document",
  "get_selection",
  "get_image",
  "set_image_width",
  "accept_proposals",
  "discard_proposals",
  // The flag only buys the user an "apply to the document" button, which has
  // nothing to apply to while no note is open.
  FLAG_SUGGESTION_TOOL_NAME,
  ...EDITING_TOOL_NAMES
];

/**
 * What a document tool answers while no note is open.
 *
 * The wording matters more than it looks: a bare "no editor is open" is what
 * made the model report the user's whole request as impossible, including the
 * parts (creating a note, searching the vault) that never needed an editor. So
 * the result says what is unavailable, what still is, and what to do instead —
 * and marks itself retryable, because reaching for write_file after this is the
 * model correcting itself, not a failure the user has to see.
 */
function noDocumentResult(name: string): ToolResult {
  const alternative = EDITING_TOOL_NAMES.includes(name)
    ? "To write a note, call write_file with a path and the complete text — that needs no open editor. If " +
      "you do not have write_file, the agent's file access is switched off: tell the user they can enable " +
      "it in the AI settings, and do not describe this as an error."
    : "Work from the vault tools instead (list_files / read_file / search_vault), which do not need an " +
      "open editor.";

  return {
    content:
      `Error: no note is open in the editor, so ${name} has nothing to work on. This is not a malfunction ` +
      `and it does NOT block the rest of the request. ${alternative}`,
    retryable: true
  };
}

// An image is an atom node carrying no text, so its ![alt](path) markdown
// exists only in the serialization — no text search can ever locate it (see
// findTextRange in src/lib/editor/textSearch.ts). Without this check a model
// asked to resize an image retries the same impossible replace_passage call
// until the agent loop gives up.
const IMAGE_ONLY_PASSAGE = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;

// Tool results are short, model-facing strings rather than structured data —
// even a weak local model reliably learns "OK: selection replaced." /
// "Error: nothing is selected." as a clear signal of what worked. The chat
// UI never shows this text directly; it renders a localized status line
// keyed off the tool call's name instead (see ChatPanel).
export async function executeTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  let effectiveArgs = args;
  let repairedDiagrams = 0;

  // Repairing before the tool runs, so what lands in the document is the
  // working diagram. The unquoted label with parentheses is the one slip small
  // models cannot talk themselves out of: the rule is in the system prompt and
  // in the warning below, and gemma-4-E4B still read the parser's message as
  // "a limitation in the rendering engine, rather than a syntax error on my
  // part" and offered a plain list instead. repairMermaidArgs re-parses its own
  // output, so it either produces a diagram Mermaid accepts or leaves the text
  // untouched.
  if (WRITING_TOOL_NAMES.has(name)) {
    const repair = await repairMermaidArgs(args);

    if (repair) {
      effectiveArgs = repair.args;
      repairedDiagrams = repair.repaired;
    }
  }

  const result = await runTool(name, effectiveArgs);

  // Whatever the repair could not save — a label with a double quote in it, or
  // a diagram broken in some other way. Parsing it here hands the model
  // Mermaid's own message plus the corrected line while it can still act on it.
  if (result.content.startsWith("OK") && WRITING_TOOL_NAMES.has(name)) {
    const note = await mermaidSyntaxNote(effectiveArgs, decodeEscapedLineBreaks, async (source) => {
      const { validateMermaid } = await import("@/lib/diagrams/mermaidRenderer");
      const message = await validateMermaid(source);
      return message === null ? null : explainMermaidError(source, message);
    }).catch(() => null);

    if (note) {
      return { ...result, content: `${result.content}

${note}` };
    }

    // Said out loud because the model is about to describe its own proposal to
    // the user: without this it would quote the diagram it sent, not the one
    // that is now in the document, and a follow-up edit would reintroduce the
    // error it never learned about.
    if (repairedDiagrams > 0) {
      return {
        ...result,
        content:
          `${result.content}

[Note: ${repairedDiagrams} Mermaid diagram(s) in this text had unquoted ` +
          "node labels, which do not parse. They were corrected automatically (labels wrapped in double " +
          'quotes, e.g. A["Backen (45 Min.)"]) and the diagram now renders. Use that quoted form when you ' +
          "write diagrams, and do not propose the unquoted version again.]"
      };
    }
  }

  return result;
}

const WRITING_TOOL_NAMES = new Set([
  "write_file",
  "edit_file",
  "multi_edit",
  "replace_passage",
  "replace_selection",
  "insert_at_cursor"
]);

async function runTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  // A read-only assistant is never offered a writing tool, but a name resolved
  // through canonicalToolName or recovered from the answer text never went
  // through that offer. One gate in front of every tool, the open note's
  // proposals and reminders included; executeFileTool checks it again for its
  // own callers.
  if (!agentCapabilities().write && isWriteToolName(name)) {
    return readOnlyResult();
  }

  // The vault agent's file tools work on files other than the open one, so
  // they run before the editor check — the whole point of them is that they
  // work with no document open at all. They are also deliberately outside the
  // open-review guard below: that guard is about the open document's widgets,
  // and blocking every file in the vault because one passage of one document
  // is waiting for review would kill multi-file work before it starts.
  const fileResult = await executeFileTool(name, args);

  if (fileResult) {
    return fileResult;
  }

  // Before the editor check for the same reason: a reminder on another note
  // needs no editor. The open note's half reaches the editor through the
  // bridge handed in here.
  if (REMINDER_TOOL_NAMES.includes(name)) {
    return executeReminderTool(name, args, bridge);
  }

  if (!bridge) {
    return { content: "Error: no editor is open." };
  }

  // Checked before anything else the editor tools do: with no note open every
  // one of them would otherwise answer with a symptom ("nothing is selected",
  // "could not propose an insertion") instead of with the cause.
  if (DOCUMENT_TOOL_NAMES.includes(name) && !bridge.hasDocument()) {
    return noDocumentResult(name);
  }

  // The serializer writes checkbox brackets escaped ("- \[ \] …"), and a model
  // that copies a checklist item back from get_document hands the escaped form
  // straight to an editing tool — where markdown-it no longer recognizes it as
  // a checkbox and the item silently degrades to a plain bullet. Normalizing
  // both directions keeps the agent working with the form that round-trips.
  // decodeEscapedLineBreaks handles the other half of the same problem: a text
  // the model escaped one time too many, arriving with literal "\n" in place of
  // its line breaks.
  const asString = (value: unknown): string =>
    normalizeEscapedCheckboxes(
      decodeEscapedLineBreaks(typeof value === "string" ? value : String(value ?? ""))
    );

  // The editing tools are off limits while an earlier turn's review is still
  // open — a new proposal next to unsettled ones is what the user has to
  // untangle afterwards. The reading tools stay available: the model still
  // needs them to work out what the user is asking for.
  if (EDITING_TOOL_NAMES.includes(name) || name === FLAG_SUGGESTION_TOOL_NAME) {
    const blocked = blockedByOpenReview();

    if (blocked) {
      return { content: blocked };
    }
  }

  switch (name) {
    case "get_document": {
      const document = normalizeEscapedCheckboxes(bridge.getDocument());

      if (!document.trim()) {
        return { content: EMPTY_DOCUMENT_NOTE + pendingProposalNote() };
      }

      // The red error box a broken diagram renders as lives in React state, not
      // in the text — so reading the document is the one moment where the model
      // can be told what the user is looking at.
      return {
        content: document + pendingProposalNote() + (await mermaidNoteFor(document))
      };
    }
    case "get_selection":
      return { content: bridge.getSelection() || "(no selection)" };
    // The knowledge base tools read files the user never opened, which is why
    // they are gated on the vault's own setting rather than on the editor
    // bridge. ragSearch re-checks that setting on every call, so a request that
    // was in flight when the user switched the feature off finds nothing.
    case "search_vault":
      return runVaultSearch(args);
    case "read_note":
      return runReadNote(args);
    case "get_image":
      return resolveImageArgument(args.path);
    case "set_image_width":
      return resizeImage(args);
    case "accept_proposals":
      return settleProposals(true);
    case "discard_proposals":
      return settleProposals(false);
    case "replace_selection":
      return proposalResult(bridge.proposeSelectionReplacement(asString(args.new_text)), {
        proposed:
          "OK: change proposed for the selection. The user sees it inline and will accept or discard it. " +
          "It is NOT part of the document yet — do not verify it with get_document.",
        failed:
          "Error: the user has nothing selected, so there is no selection to replace. Call replace_passage " +
          "instead with the exact passage you mean as old_text."
      });
    case "insert_at_cursor":
      return proposalResult(bridge.proposeInsertion(asString(args.text), insertAnchorArgument(args)), {
        proposed:
          "OK: insertion proposed. The user sees it inline and will accept or discard it. It is NOT part " +
          "of the document yet — do not call get_document to verify it, and do not propose it again.",
        failed:
          "Error: the text argument was empty, so there was nothing to insert. Call insert_at_cursor again " +
          "with the complete Markdown you want in the document."
      });
    case "replace_passage": {
      // A model quoting a block from get_document quotes its reminder marker
      // along with it, but the marker is a block attribute in the editor, not
      // text the passage could be found by.
      const oldText = stripReminderMarkers(asString(args.old_text));

      if (IMAGE_ONLY_PASSAGE.test(oldText)) {
        return {
          content:
            "Error: an image cannot be edited as text — its markdown is not part of the document's text. " +
            "To change its size call set_image_width with the image path."
        };
      }

      return proposalResult(bridge.proposePassageReplacement(oldText, asString(args.new_text)), {
        proposed:
          "OK: change proposed for that passage. The user sees it inline and will accept or discard it. " +
          "It is NOT part of the document yet — do not call get_document to verify it, and do not propose " +
          "it again."
      });
    }
    case FLAG_SUGGESTION_TOOL_NAME:
      return {
        content:
          "OK: the user now sees a button to apply your last reply's suggestion. Wait for their decision — " +
          "do not repeat or reformulate the suggestion, and do not also propose it with an editing tool " +
          "unless the user explicitly asks you to apply it."
      };
    default:
      // Naming what there is instead of only what there isn't: a model that
      // invented a tool name has to be able to pick the right one from this
      // answer, or it spends the rest of the turn guessing. Retryable for the
      // same reason — the next call is normally the correct one.
      return {
        content:
          `Error: there is no tool called "${name}". The tools you have for the open document are ` +
          "get_document, get_selection, replace_passage, replace_selection, insert_at_cursor, get_image " +
          "and set_image_width. Anything about other notes goes through the file tools (list_files, " +
          "read_file, write_file, edit_file, …) if they were offered to you. Call one of those, and if " +
          "none of them can do what you need, say so plainly instead of inventing a tool.",
        retryable: true
      };
  }
}
