import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";

import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";

import { EditorFileContext } from "@/lib/editorFileContext";
import { normalizeHtmlSource } from "@/lib/editor/extensions/htmlBlock";
import { sanitizeHtmlBlock, VAULT_SRC_ATTRIBUTE } from "@/lib/editor/htmlSanitize";
import { guessImageMimeType } from "@/lib/fileSystem";
import { dirname, join } from "@/platform/paths";
import { readFile } from "@/platform/vaultFs";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

/**
 * Puts the placeholder a Markdown image shows when its file is missing in
 * place of the image, instead of the browser's broken-image icon.
 */
function showMissingImage(image: HTMLImageElement, label: (src: string) => string): void {
  const placeholder = document.createElement("span");
  placeholder.className = "editor-image-wrapper__placeholder";
  placeholder.textContent = label(image.getAttribute(VAULT_SRC_ATTRIBUTE) ?? image.getAttribute("src") ?? "");
  image.replaceWith(placeholder);
}

/**
 * Loads the images of a rendered section whose path is relative to the note,
 * as blob URLs, like ImageView does for Markdown images. An image that cannot
 * be loaded, from the vault or the web, shows the placeholder. Returns the
 * cleanup.
 */
function resolveVaultImages(root: HTMLElement, filePath: string | null, label: (src: string) => string): () => void {
  const images = [...root.querySelectorAll<HTMLImageElement>(`img[${VAULT_SRC_ATTRIBUTE}]`)];
  const urls: string[] = [];
  let active = true;

  root.querySelectorAll<HTMLImageElement>("img").forEach((image) => {
    if (image.complete && image.hasAttribute("src") && image.naturalWidth === 0) {
      showMissingImage(image, label);
      return;
    }

    image.addEventListener("error", () => active && showMissingImage(image, label), { once: true });
  });

  if (images.length > 0 && !filePath) {
    images.forEach((image) => showMissingImage(image, label));
  }

  if (images.length > 0 && filePath) {
    void (async () => {
      const directory = await dirname(filePath);

      for (const image of images) {
        try {
          const path = await join(directory, image.getAttribute(VAULT_SRC_ATTRIBUTE) ?? "");
          const data = await readFile(path);

          if (!active) {
            return;
          }

          const url = URL.createObjectURL(new Blob([data], { type: guessImageMimeType(path) }));
          urls.push(url);
          image.src = url;
        } catch {
          if (active) {
            showMissingImage(image, label);
          }
        }
      }
    })();
  }

  return () => {
    active = false;
    urls.forEach((url) => URL.revokeObjectURL(url));
  };
}

export function HtmlBlockView({ node, editor, getPos, updateAttributes, deleteNode, selected }: ReactNodeViewProps) {
  const { t } = useTranslation();
  const { filePath } = useContext(EditorFileContext);
  const renderHtml = useEditorSettingsStore((state) => state.renderHtml);
  const source = String(node.attrs.source ?? "");
  const [editing, setEditing] = useState(false);
  // Leaving the source runs once, however it is left: Escape focuses the
  // editor, and the blur that follows must not commit a second time (with
  // the block already deleted, a second deleteNode removed the next block).
  const editingRef = useRef(false);
  // Nothing visible on screen: an opening or closing tag on its own, a
  // comment, or markup the block's box clips away. The source then stands in,
  // small and muted, so the block can still be found and edited.
  const [empty, setEmpty] = useState(false);
  const renderedRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const host = renderedRef.current;

    if (!host || editing || !renderHtml) {
      return;
    }

    host.replaceChildren(sanitizeHtmlBlock(source));
    const releaseImages = resolveVaultImages(host, filePath, (src) => t("imageView.notFound", { src }));
    // Measured, not guessed from the markup: images load later, and what
    // the containment clips is only known after layout.
    const measure = () => setEmpty(host.getBoundingClientRect().height < 2);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(host);
    measure();

    return () => {
      observer?.disconnect();
      releaseImages();
    };
  }, [source, editing, renderHtml, filePath, t]);

  // The source grows with what is typed instead of scrolling inside the note.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [editing, source]);

  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
    }
  }, [editing]);

  // A locked editor (staged review, read-only views) never opens the source.
  useEffect(() => {
    if (!editor.isEditable) {
      setEditing(false);
    }
  }, [editor.isEditable, selected]);

  const startEditing = (event: MouseEvent) => {
    // A link in the section is followed by the editor's own click handler
    // (htmlBlockStopEvent lets the click through to it). Never by the
    // browser: that would navigate the whole app away, in the views without
    // such a handler (the reference pane, the AI preview) too.
    if ((event.target as HTMLElement).closest("a[href]")) {
      event.preventDefault();
      return;
    }

    if (!editor.isEditable) {
      return;
    }

    event.preventDefault();
    editingRef.current = true;
    setEditing(true);
  };

  /** Commits the source; false when the block was deleted for being empty. */
  const finishEditing = (): boolean => {
    if (!editingRef.current) {
      return true;
    }

    editingRef.current = false;
    setEditing(false);
    const normalized = normalizeHtmlSource(textareaRef.current?.value ?? source);

    if (!normalized) {
      deleteNode();
      return false;
    }

    if (normalized !== String(node.attrs.source ?? "")) {
      updateAttributes({ source: normalized });
    }

    return true;
  };

  const leaveToEditor = () => {
    const position = getPos();
    const kept = finishEditing();

    if (typeof position !== "number" || editor.isDestroyed) {
      return;
    }

    const { view } = editor;
    const { doc } = view.state;

    // The block stays selected; a deleted one leaves the caret where it was.
    const selection = kept
      ? NodeSelection.create(doc, position)
      : TextSelection.near(doc.resolve(Math.min(position, doc.content.size)));
    view.dispatch(view.state.tr.setSelection(selection));
    view.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
      event.preventDefault();
      leaveToEditor();
    }
  };

  const classes = ["html-block"];

  if (selected) {
    classes.push("html-block--selected");
  }

  if (editing) {
    return (
      <NodeViewWrapper className={`${classes.join(" ")} html-block--editing`}>
        <div className="html-block__label" contentEditable={false}>
          {t("editor.htmlBlockSource")}
        </div>
        <textarea
          ref={textareaRef}
          className="html-block__source"
          defaultValue={source}
          spellCheck={false}
          aria-label={t("editor.htmlBlockSource")}
          onInput={(event) => {
            const textarea = event.currentTarget;
            textarea.style.height = "auto";
            textarea.style.height = `${textarea.scrollHeight}px`;
            // Into the document right away, so a save while the source is
            // still open writes what is on screen. Leaving tidies it up.
            if (textarea.value.trim()) {
              updateAttributes({ source: textarea.value });
            }
          }}
          onBlur={finishEditing}
          onKeyDown={handleKeyDown}
        />
      </NodeViewWrapper>
    );
  }

  if (!renderHtml) {
    return (
      <NodeViewWrapper className={`${classes.join(" ")} html-block--plain`}>
        <pre className="html-block__plain" contentEditable={false} onClick={startEditing}>
          {source}
        </pre>
      </NodeViewWrapper>
    );
  }

  return (
    // The whole block takes the click: an empty one is only a thin strip with
    // its source on the left.
    <NodeViewWrapper
      className={empty ? `${classes.join(" ")} html-block--empty` : classes.join(" ")}
      title={editor.isEditable ? t("editor.htmlBlockEdit") : undefined}
      onClick={startEditing}
    >
      <div ref={renderedRef} className="html-block__rendered" contentEditable={false} />
      {empty ? (
        <div className="html-block__marker" contentEditable={false}>
          {source}
        </div>
      ) : null}
    </NodeViewWrapper>
  );
}
