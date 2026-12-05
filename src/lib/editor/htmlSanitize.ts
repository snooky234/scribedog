import DOMPurify from "dompurify";

import { ABSOLUTE_URL_PATTERN } from "@/lib/vaultPaths";

// What a section of raw HTML in a note may put on screen. The note's own
// source is never touched; only what the editor shows is cleaned.
//
// DOMPurify already drops <script>, every on* handler and javascript: URLs.
// On top of that nothing that runs or embeds another document (iframe,
// object, embed), nothing that styles or redirects the app around the note
// (style, link, meta, base), no form controls and no players: a README's
// markup is there to be looked at, and a button or a video's controls inside
// the editor would only steal clicks.
const FORBID_TAGS = [
  "script",
  "style",
  "link",
  "meta",
  "base",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "select",
  "option",
  "textarea",
  "template",
  "slot",
  "dialog",
  "audio",
  "video",
  "track"
];

// The editor's own handlers decide what a click does; the id of an element in
// a note must not collide with the app's, and a class would pick up the app's
// own styles (a utility class can lay an element over the whole window).
const FORBID_ATTR = [
  "id",
  "class",
  "name",
  "form",
  "formaction",
  "autofocus",
  "tabindex",
  "contenteditable",
  "srcdoc"
];

/** Attribute the original relative path of an image is kept in until it is resolved. */
export const VAULT_SRC_ATTRIBUTE = "data-vault-src";

let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier(): ReturnType<typeof DOMPurify> {
  if (!purifier) {
    purifier = DOMPurify(window);
    // Links open through the editor's own click handler, never as a new
    // window of the webview; a target would only be noise.
    purifier.addHook("afterSanitizeAttributes", (node) => {
      if (node instanceof Element && node.hasAttribute("target")) {
        node.removeAttribute("target");
      }
    });
  }

  return purifier;
}

/**
 * The section as a fragment that is safe to put into the editor. Relative
 * image paths are moved into VAULT_SRC_ATTRIBUTE: the browser would load them
 * against the app's own address otherwise. resolveVaultImages loads them.
 */
export function sanitizeHtmlBlock(source: string): DocumentFragment {
  const fragment =
    getPurifier().sanitize(source, {
      FORBID_TAGS,
      FORBID_ATTR,
      RETURN_DOM_FRAGMENT: true
    }) ?? document.createDocumentFragment();

  fragment.querySelectorAll("img[src]").forEach((image) => {
    const src = image.getAttribute("src") ?? "";

    if (src && !ABSOLUTE_URL_PATTERN.test(src)) {
      image.removeAttribute("src");
      image.setAttribute(VAULT_SRC_ATTRIBUTE, src);
    }
  });

  // A source set with a relative candidate cannot be resolved here; the
  // <img> beside it is the fallback every browser shows then.
  fragment.querySelectorAll("source[srcset], img[srcset]").forEach((element) => {
    const candidates = (element.getAttribute("srcset") ?? "")
      .split(",")
      .map((candidate) => candidate.trim().split(/\s+/)[0])
      .filter(Boolean);

    if (candidates.length === 0 || candidates.some((url) => !ABSOLUTE_URL_PATTERN.test(url))) {
      element.removeAttribute("srcset");
    }
  });

  fragment.querySelectorAll("img").forEach((image) => {
    // Dragging the picture would drop a copy of it into the note.
    image.setAttribute("draggable", "false");
  });

  return fragment;
}
