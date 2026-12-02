import type { Editor as TipTapEditor } from "@tiptap/react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { DetailsFileInfoSection } from "@/components/editor/DetailsFileInfoSection";
import { DetailsLinksSection } from "@/components/editor/DetailsLinksSection";
import { DetailsOutlineSection } from "@/components/editor/DetailsOutlineSection";
import {
  DetailsPlacemarksSection,
  type PlacemarkFocusRequest
} from "@/components/editor/DetailsPlacemarksSection";
import { useDocumentOutline } from "@/components/editor/useDocumentOutline";
import type { OutlineHeading } from "@/lib/editor/documentOutline";

type DetailsPanelProps = {
  editor: TipTapEditor | null;
  folderPath: string | null;
  filePath: string | null;
  /** Live markdown of the open document, shared by the text-based sections. */
  markdown: string;
  vaultFilePaths: string[];
  /** Bumped when the editor hands keyboard focus to the outline (Tab). */
  outlineFocusRequestId: number;
  placemarkFocusRequest: PlacemarkFocusRequest | null;
  onPlacemarkFocusRequestHandled: () => void;
  onJumpToHeading: (heading: OutlineHeading) => void;
  onRequestEditorFocus: () => void;
  onRequestFileOpen?: (filePath: string) => void;
  onClose: () => void;
  /** Current panel width in pixels, set by the resizer handle in Editor.tsx. */
  width: number;
};

/**
 * Side panel with everything about the open note that is not the text itself:
 * its outline, its file info, then its links and backlinks. Sections read the
 * live document; the parts backed by disk (the vault scan, the timestamps)
 * follow the folder watcher through the store, so no manual refresh is needed.
 */
export function DetailsPanel({
  editor,
  folderPath,
  filePath,
  markdown,
  vaultFilePaths,
  outlineFocusRequestId,
  placemarkFocusRequest,
  onPlacemarkFocusRequestHandled,
  onJumpToHeading,
  onRequestEditorFocus,
  onRequestFileOpen,
  onClose,
  width
}: DetailsPanelProps) {
  const { t } = useTranslation();
  const outline = useDocumentOutline(editor);

  return (
    <aside
      className="details-sidebar"
      aria-label={t("detailsPanel.title")}
      style={{ "--details-panel-width": `${width}px` } as React.CSSProperties}
    >
      <div className="details-sidebar__header">
        <h3 className="details-sidebar__title">{t("detailsPanel.title")}</h3>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("detailsPanel.close")}
          title={t("detailsPanel.close")}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>

      <ScrollArea className="details-sidebar__scroll">
        <DetailsOutlineSection
          headings={outline.headings}
          activeIndex={outline.activeIndex}
          focusRequestId={outlineFocusRequestId}
          onJump={onJumpToHeading}
          onRequestEditorFocus={onRequestEditorFocus}
        />
        <DetailsPlacemarksSection
          editor={editor}
          focusRequest={placemarkFocusRequest}
          onFocusRequestHandled={onPlacemarkFocusRequestHandled}
          onRequestEditorFocus={onRequestEditorFocus}
        />
        <DetailsFileInfoSection filePath={filePath} markdown={markdown} />
        <DetailsLinksSection
          folderPath={folderPath}
          filePath={filePath}
          markdown={markdown}
          vaultFilePaths={vaultFilePaths}
          onRequestFileOpen={onRequestFileOpen}
        />
      </ScrollArea>
    </aside>
  );
}
