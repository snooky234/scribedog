import { useState } from "react";
import { Download, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AssistantImportDialog } from "@/components/AssistantImportDialog";
import { Button } from "@/components/ui/button";
import { useDismissOnOverlayClick } from "@/hooks/useDismissOnOverlayClick";
import { assistantsExportFileName } from "@/lib/chat/assistantImport";
import { serializeAssistantsFile } from "@/lib/chat/assistantModel";
import { platform } from "@/platform";
import {
  DEFAULT_ASSISTANT_ID,
  useAssistantsStore,
  type Assistant
} from "@/store/useAssistantsStore";

type AssistantsSettingsProps = {
  // null requests creating a new assistant. Editing happens in its own modal
  // dialog on top of the app, so the settings dialog gets closed meanwhile.
  onEditRequest: (assistant: Assistant | null) => void;
};

export function AssistantsSettings({ onEditRequest }: AssistantsSettingsProps) {
  const { t } = useTranslation();
  const assistants = useAssistantsStore((state) => state.assistants);
  const removeAssistant = useAssistantsStore((state) => state.removeAssistant);

  const vaultPath = useAssistantsStore((state) => state.vaultPath);

  const [pendingDelete, setPendingDelete] = useState<Assistant | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const dismissProps = useDismissOnOverlayClick(() => setPendingDelete(null));

  // The same format as the vault's own assistants.json, so an export and that
  // file can both be imported into another vault.
  const exportToFile = async () => {
    if (!platform.downloads) {
      return;
    }

    const vaultName = vaultPath?.split(/[\\/]/).filter(Boolean).pop() ?? "";

    try {
      const done = await platform.downloads.saveFile({
        fileName: assistantsExportFileName(vaultName),
        data: serializeAssistantsFile(assistants),
        mimeType: "application/json"
      });

      setExportNotice(done ? t("assistants.export.done") : null);
    } catch (error) {
      setExportNotice(t("assistants.export.failed", { error: String(error) }));
    }
  };

  const displayName = (assistant: Assistant) =>
    assistant.id === DEFAULT_ASSISTANT_ID && !assistant.name
      ? t("assistants.defaultName")
      : assistant.name;

  const displayDescription = (assistant: Assistant) =>
    assistant.id === DEFAULT_ASSISTANT_ID && !assistant.description
      ? t("assistants.defaultDescription")
      : assistant.description;

  return (
    <div className="assistants">
      <ul className="assistants__list">
        {assistants.map((assistant) => (
          <li key={assistant.id} className="assistants__item">
            <button
              type="button"
              className="assistants__item-main"
              onClick={() => onEditRequest(assistant)}
              title={t("assistants.editAssistant")}
            >
              <span className="assistants__item-emoji" aria-hidden="true">
                {assistant.emoji || "•"}
              </span>
              <span className="assistants__item-text">
                <span className="assistants__item-name">{displayName(assistant)}</span>
                {displayDescription(assistant) ? (
                  <span className="assistants__item-description">{displayDescription(assistant)}</span>
                ) : null}
              </span>
            </button>
            <span className="assistants__item-actions">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={t("assistants.editAssistant")}
                title={t("assistants.editAssistant")}
                onClick={() => onEditRequest(assistant)}
              >
                <Pencil />
              </Button>
              {assistant.id !== DEFAULT_ASSISTANT_ID ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t("assistants.deleteAssistant")}
                  title={t("assistants.deleteAssistant")}
                  onClick={() => setPendingDelete(assistant)}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <div className="assistants__toolbar">
        <Button type="button" variant="outline" onClick={() => onEditRequest(null)}>
          <Plus />
          {t("assistants.addAssistant")}
        </Button>
        <Button type="button" variant="outline" onClick={() => setImportOpen(true)}>
          <Upload />
          {t("assistants.import.open")}
        </Button>
        {platform.downloads ? (
          <Button type="button" variant="outline" onClick={() => void exportToFile()}>
            <Download />
            {t("assistants.export.open")}
          </Button>
        ) : null}
      </div>
      <p className="assistants__where">
        {vaultPath === null ? t("assistants.whereDevice") : t("assistants.whereVault")}
      </p>
      {exportNotice ? (
        <p className="assistants__where" role="status">
          {exportNotice}
        </p>
      ) : null}

      {importOpen ? <AssistantImportDialog onClose={() => setImportOpen(false)} /> : null}

      {pendingDelete ? (
        <div className="unsaved-dialog" role="presentation" {...dismissProps}>
          <div
            className="unsaved-dialog__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="assistant-delete-title"
            aria-describedby="assistant-delete-description"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="assistant-delete-title">{t("assistants.deleteConfirmTitle")}</h3>
            <p id="assistant-delete-description" className="unsaved-dialog__description">
              {t("assistants.deleteConfirmDescription", { name: displayName(pendingDelete) })}
            </p>

            <div className="unsaved-dialog__actions">
              <Button type="button" variant="outline" onClick={() => setPendingDelete(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  removeAssistant(pendingDelete.id);
                  setPendingDelete(null);
                }}
              >
                {t("common.delete")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
