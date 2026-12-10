import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { EmojiPicker } from "@/components/EmojiPicker";
import { SettingRow } from "@/components/settings/SettingRow";
import { useDismissOnOverlayClick } from "@/hooks/useDismissOnOverlayClick";
import { DEFAULT_CHAT_ASSISTANT_INSTRUCTION } from "@/lib/aiClient";
import type { AssistantNoteScope } from "@/lib/chat/agentScope";
import { useAiSettingsStore } from "@/store/useAiSettingsStore";
import {
  DEFAULT_ASSISTANT_ID,
  useAssistantsStore,
  type Assistant,
  type AssistantToolAccess
} from "@/store/useAssistantsStore";

const TOOL_ACCESS_HINT_KEYS: Record<AssistantToolAccess, string> = {
  full: "assistants.toolAccessFullHint",
  read: "assistants.toolAccessReadHint",
  none: "assistants.toolAccessNoneHint"
};

const NOTE_SCOPE_HINT_KEYS: Record<AssistantNoteScope, string> = {
  vault: "assistants.noteScopeVaultHint",
  folder: "assistants.noteScopeFolderHint",
  open: "assistants.noteScopeOpenHint"
};

type AssistantEditDialogProps = {
  open: boolean;
  // null: create a new assistant.
  assistant: Assistant | null;
  onClose: () => void;
};

// Grows with its content so long instructions stay fully visible while
// short ones don't waste dialog space.
function AutoGrowTextarea({
  value,
  onChange,
  placeholder
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={textareaRef}
      className="assistants__instruction"
      rows={3}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function AssistantEditDialog({ open, assistant, onClose }: AssistantEditDialogProps) {
  const dismissProps = useDismissOnOverlayClick(onClose);
  const { t } = useTranslation();
  const addAssistant = useAssistantsStore((state) => state.addAssistant);
  const updateAssistant = useAssistantsStore((state) => state.updateAssistant);

  const isEditingDefault = assistant?.id === DEFAULT_ASSISTANT_ID;

  const [emoji, setEmoji] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instruction, setInstruction] = useState("");
  const [toolAccess, setToolAccess] = useState<AssistantToolAccess>("full");
  const [noteScope, setNoteScope] = useState<AssistantNoteScope>("vault");
  // Only for the hint: the scope narrows what this switch allows, so with the
  // switch off the wider choices reach no further than the open note.
  const agentFileAccess = useAiSettingsStore((state) => state.settings.agentFileAccess);

  useEffect(() => {
    if (!open) {
      return;
    }

    setEmoji(assistant?.emoji ?? "");
    setName(
      assistant
        ? assistant.id === DEFAULT_ASSISTANT_ID && !assistant.name
          ? t("assistants.defaultName")
          : assistant.name
        : ""
    );
    setDescription(
      assistant
        ? assistant.id === DEFAULT_ASSISTANT_ID && !assistant.description
          ? t("assistants.defaultDescription")
          : assistant.description
        : ""
    );
    setInstruction(assistant?.instruction ?? "");
    setToolAccess(assistant?.toolAccess ?? "full");
    setNoteScope(assistant?.noteScope ?? "vault");
  }, [open, assistant, t]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const canSave = isEditingDefault || name.trim().length > 0;

  const save = () => {
    if (!canSave) {
      return;
    }

    const payload = {
      emoji,
      // The default assistant keeps its empty stored name so the localized
      // label stays language-aware.
      name: isEditingDefault ? "" : name.trim(),
      // Same rule as the name: the default assistant keeps its stored
      // description empty so the localized text stays language-aware.
      description: isEditingDefault ? "" : description.trim(),
      instruction: instruction.trim(),
      toolAccess,
      noteScope
    };

    if (assistant) {
      updateAssistant(assistant.id, payload);
    } else {
      addAssistant(payload);
    }

    onClose();
  };

  return (
    <div className="ai-dialog" role="presentation" {...dismissProps}>
      <div
        className="ai-dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assistant-edit-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="assistants__form-scroll">
          <h3 id="assistant-edit-title">
            {assistant ? t("assistants.editTitle") : t("assistants.newTitle")}
          </h3>

          <div className="assistants__form">
            <div className="assistants__form-row">
              <label className="ai-dialog__field assistants__emoji-field">
                <span>{t("assistants.emoji")}</span>
                <EmojiPicker
                  onSelect={setEmoji}
                  trigger={emoji ? <span aria-hidden="true">{emoji}</span> : undefined}
                />
              </label>
              <label className="ai-dialog__field assistants__name-field">
                <span>{t("assistants.name")}</span>
                <input
                  type="text"
                  value={name}
                  disabled={isEditingDefault}
                  aria-describedby={isEditingDefault ? "assistant-locked-hint" : undefined}
                  placeholder={t("assistants.namePlaceholder")}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
            </div>

            <label className="ai-dialog__field ai-dialog__field--full">
              <span>{t("assistants.description")}</span>
              <input
                type="text"
                value={description}
                disabled={isEditingDefault}
                aria-describedby={isEditingDefault ? "assistant-locked-hint" : undefined}
                placeholder={t("assistants.descriptionPlaceholder")}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>

            {/* The default assistant stores an empty name and description so
                both stay language-aware, which is why the two fields are
                locked while the instruction below is not. Without this line
                the lock reads as a bug. */}
            {isEditingDefault ? (
              <p className="assistants__locked-hint" id="assistant-locked-hint">
                {t("assistants.defaultLockedHint")}
              </p>
            ) : null}

            <label className="ai-dialog__field ai-dialog__field--full">
              <span>{t("assistants.instruction")}</span>
              <AutoGrowTextarea
                value={instruction}
                placeholder={t("assistants.instructionPlaceholder")}
                onChange={setInstruction}
              />
            </label>

            {/* A capability, not a wording: the instruction above is a request
                the model may ignore, this one removes the tools. One select
                rather than two switches, because "no tools" and "read only"
                switched on together would mean nothing. */}
            <div className="assistants__capabilities">
              <SettingRow
                full
                label={t("assistants.toolAccessLabel")}
                hint={t(TOOL_ACCESS_HINT_KEYS[toolAccess])}
              >
                <select
                  value={toolAccess}
                  onChange={(event) => setToolAccess(event.target.value as AssistantToolAccess)}
                >
                  <option value="full">{t("assistants.toolAccessFull")}</option>
                  <option value="read">{t("assistants.toolAccessRead")}</option>
                  <option value="none">{t("assistants.toolAccessNone")}</option>
                </select>
              </SettingRow>

              {/* Hidden rather than disabled for "none": that assistant reaches
                  no note at all, so a reach has nothing to narrow. The value is
                  kept and comes back when access is given again. */}
              {toolAccess !== "none" ? (
                <SettingRow
                  full
                  label={t("assistants.noteScopeLabel")}
                  hint={
                    noteScope !== "open" && !agentFileAccess
                      ? `${t(NOTE_SCOPE_HINT_KEYS[noteScope])} ${t("assistants.noteScopeNeedsFileAccess")}`
                      : t(NOTE_SCOPE_HINT_KEYS[noteScope])
                  }
                >
                  <select
                    value={noteScope}
                    onChange={(event) => setNoteScope(event.target.value as AssistantNoteScope)}
                  >
                    <option value="open">{t("assistants.noteScopeOpen")}</option>
                    <option value="folder">{t("assistants.noteScopeFolder")}</option>
                    <option value="vault">{t("assistants.noteScopeVault")}</option>
                  </select>
                </SettingRow>
              ) : null}
            </div>
          </div>
        </div>

        <div className="assistants__form-actions">
          {isEditingDefault ? (
            <Button
              type="button"
              variant="outline"
              className="assistants__reset"
              onClick={() => setInstruction(DEFAULT_CHAT_ASSISTANT_INSTRUCTION)}
            >
              <RotateCcw />
              {t("assistants.resetToDefault")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={!canSave} onClick={save}>
            {t("common.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}
