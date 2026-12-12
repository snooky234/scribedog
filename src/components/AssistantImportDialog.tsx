import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { FileUp, MonitorSmartphone } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { useDismissOnOverlayClick } from "@/hooks/useDismissOnOverlayClick";
import {
  buildImportedAssistants,
  offeredAssistants,
  planAssistantImport,
  readImportSource,
  type AssistantImportError,
  type AssistantImportSource
} from "@/lib/chat/assistantImport";
import { DEFAULT_ASSISTANT_ID, type Assistant } from "@/lib/chat/assistantModel";
import { allowFileAccess } from "@/lib/fileSystem";
import { platform, requireLocalFs } from "@/platform";
import { createAssistantId, readDeviceAssistants, useAssistantsStore } from "@/store/useAssistantsStore";

type AssistantImportDialogProps = {
  onClose: () => void;
};

type Notice = { tone: "info" | "error"; text: string };

/**
 * Adds assistants to the open vault from an exported file, another vault's
 * `.scribedog/assistants.json`, or the list this device kept before
 * assistants moved into the vault. Shows what a source offers first and adds
 * only what is ticked; an import never replaces anything the vault has.
 */
export function AssistantImportDialog({ onClose }: AssistantImportDialogProps) {
  const { t } = useTranslation();
  const vaultPath = useAssistantsStore((state) => state.vaultPath);
  const assistants = useAssistantsStore((state) => state.assistants);
  const importAssistants = useAssistantsStore((state) => state.importAssistants);

  const [offered, setOffered] = useState<Assistant[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dismissProps = useDismissOnOverlayClick(onClose);

  // The device list only means something next to a vault: without one, it is
  // the list on screen already.
  const deviceSource = useMemo(
    () => (vaultPath === null ? null : offeredAssistants(readDeviceAssistants())),
    [vaultPath]
  );

  const candidates = useMemo(
    () => (offered ? planAssistantImport(offered, assistants) : []),
    [offered, assistants]
  );

  const errorText = (error: AssistantImportError) => t(`assistants.import.errors.${error}`);

  const showSource = (source: AssistantImportSource) => {
    if (!source.ok) {
      setOffered(null);
      setNotice({ tone: "error", text: errorText(source.error) });
      return;
    }

    const plan = planAssistantImport(source.assistants, assistants);

    setOffered(source.assistants);
    setChosen(new Set(plan.filter((entry) => !entry.alreadyPresent).map((entry) => entry.assistant.id)));
    setNotice(
      plan.every((entry) => entry.alreadyPresent)
        ? { tone: "info", text: t("assistants.import.allPresent") }
        : null
    );
  };

  const readFailed = (error: unknown) =>
    setNotice({ tone: "error", text: t("assistants.import.readFailed", { error: String(error) }) });

  // The desktop picks through the native dialog and reads from disk; the
  // browser has neither, so it uses a file input. One button either way.
  const nativePick = platform.dialogs !== null && platform.localFs !== null;

  const chooseFile = async () => {
    if (!nativePick || !platform.dialogs) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const [path] = await platform.dialogs.chooseFiles({
        title: t("assistants.import.fileTitle"),
        filters: [{ name: t("assistants.import.fileFilter"), extensions: ["json"] }]
      });

      if (!path) {
        return;
      }

      await allowFileAccess(path).catch(() => undefined);
      showSource(readImportSource(await requireLocalFs().readTextFile(path)));
    } catch (error) {
      readFailed(error);
    }
  };

  const handleFileInput = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    try {
      showSource(readImportSource(await file.text()));
    } catch (error) {
      readFailed(error);
    }
  };

  const toggle = (id: string) => {
    setChosen((current) => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  };

  const runImport = () => {
    const picked = candidates
      .filter((entry) => !entry.alreadyPresent && chosen.has(entry.assistant.id))
      .map((entry) => entry.assistant);
    const added = buildImportedAssistants(picked, assistants, {
      defaultName: t("assistants.import.importedDefaultName"),
      createId: createAssistantId
    });

    importAssistants(added);
    onClose();
  };

  const displayName = (assistant: Assistant) =>
    assistant.id === DEFAULT_ASSISTANT_ID && !assistant.name ? t("assistants.import.importedDefaultName") : assistant.name;

  const accessLabel = (assistant: Assistant) => {
    if (assistant.toolAccess === "none") {
      return t("assistants.toolAccessNone");
    }

    const access = assistant.toolAccess === "read" ? t("assistants.toolAccessRead") : t("assistants.toolAccessFull");
    const reach =
      assistant.noteScope === "open"
        ? t("assistants.noteScopeOpen")
        : assistant.noteScope === "folder"
          ? t("assistants.noteScopeFolder")
          : t("assistants.noteScopeVault");

    return `${access} · ${reach}`;
  };

  const chosenCount = candidates.filter((entry) => !entry.alreadyPresent && chosen.has(entry.assistant.id)).length;

  return (
    <div className="unsaved-dialog" role="presentation" {...dismissProps}>
      <div
        className="unsaved-dialog__panel assistant-import"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assistant-import-title"
        aria-describedby="assistant-import-description"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="assistant-import-title">{t("assistants.import.title")}</h3>
        <p id="assistant-import-description" className="unsaved-dialog__description">
          {t("assistants.import.description")}
        </p>

        <div className="assistant-import__sources">
          <Button type="button" variant="outline" onClick={() => void chooseFile()}>
            <FileUp />
            {t("assistants.import.fromFile")}
          </Button>
          {deviceSource?.ok ? (
            <Button type="button" variant="outline" onClick={() => showSource(deviceSource)}>
              <MonitorSmartphone />
              {t("assistants.import.fromDevice")}
            </Button>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => void handleFileInput(event)}
          />
        </div>

        {notice ? (
          <p
            className={`assistant-import__notice${notice.tone === "error" ? " assistant-import__notice--error" : ""}`}
            role={notice.tone === "error" ? "alert" : "status"}
          >
            {notice.text}
          </p>
        ) : null}

        {candidates.length > 0 ? (
          <>
            <ul className="assistants__list assistant-import__list">
              {candidates.map(({ assistant, alreadyPresent }) => (
                <li key={assistant.id} className="assistants__item">
                  <label className="assistant-import__row">
                    <input
                      type="checkbox"
                      checked={!alreadyPresent && chosen.has(assistant.id)}
                      disabled={alreadyPresent}
                      onChange={() => toggle(assistant.id)}
                    />
                    <span className="assistants__item-emoji" aria-hidden="true">
                      {assistant.emoji || "•"}
                    </span>
                    <span className="assistants__item-text">
                      <span className="assistants__item-name">{displayName(assistant)}</span>
                      {assistant.description ? (
                        <span className="assistants__item-description">{assistant.description}</span>
                      ) : null}
                      <span className="assistants__item-description">
                        {alreadyPresent ? t("assistants.import.alreadyPresent") : accessLabel(assistant)}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="assistant-import__hint">{t("assistants.import.accessHint")}</p>
          </>
        ) : null}

        <div className="unsaved-dialog__actions">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={chosenCount === 0} onClick={runImport}>
            {t("assistants.import.confirm", { count: chosenCount })}
          </Button>
        </div>
      </div>
    </div>
  );
}
