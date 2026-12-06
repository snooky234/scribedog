import {
  BellPlus,
  BellRing,
  Bold,
  Brain,
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsDownUp,
  ChevronsUpDown,
  Code,
  Code2,
  CheckSquare,
  CircleCheck,
  Ellipsis,
  EllipsisVertical,
  Focus,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Highlighter,
  Camera,
  FolderOpen,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Info,
  Italic,
  Link2,
  List,
  ListChevronsDownUp,
  ListOrdered,
  Megaphone,
  MessagesSquare,
  OctagonAlert,
  PencilLine,
  PanelRight,
  PawPrint,
  Pin,
  Pilcrow,
  Redo2,
  FileDown,
  Printer,
  Quote,
  Search,
  SeparatorHorizontal,
  Sparkles,
  SpellCheck,
  Strikethrough,
  TriangleAlert,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import type { Editor } from "@tiptap/react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Menu,
  MenuCheckboxItem,
  MenuCheckboxItemIndicator,
  MenuItem,
  MenuPopup,
  MenuPortal,
  MenuPositioner,
  MenuShortcut,
  MenuTrigger,
} from "@/components/ui/menu";
import { Toggle } from "@/components/ui/toggle";
import { useCoarsePointer, useLayoutMode } from "@/hooks/useLayoutMode";
import { useShortcutLabel } from "@/hooks/useShortcutLabel";
import { EmojiPicker } from "@/components/EmojiPicker";
import { PageLinesMenuItem } from "@/components/PageLinesMenuItem";
import { TableGridPicker } from "@/components/TableGridPicker";
import { TableMenu } from "@/components/TableMenu";
import { ZoomControl } from "@/components/ZoomControl";
import {
  CALLOUT_VARIANTS,
  type CalloutVariant,
} from "@/lib/editor/extensions/callout";
import { isHighlighterModeActive } from "@/lib/editor/extensions/highlight";
import { findReminderBlock } from "@/lib/editor/extensions/reminder";
import { setAllHeadingsFolded } from "@/lib/editor/headingFold";
import { checkSpellcheckDictionary } from "@/lib/spellcheckDictionary";
import { useAiModelsStore } from "@/store/useAiModelsStore";
import { useAiSettingsStore } from "@/store/useAiSettingsStore";
import { useChatStore } from "@/store/useChatStore";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";
import { platform } from "@/platform";
import type { ImageSource } from "@/platform/types";

type ToolbarProps = {
  editor: Editor;
  onLinkRequest: () => void;
  /** Opens the reminder dialog for the block under the caret. */
  onReminderRequest: () => void;
  onImageInsertRequest: (source?: ImageSource) => void;
  onDrawingRequest: () => void;
  onAiRequest: () => void;
  onAiCheckRequest: () => void;
  onAiSettingsRequest: () => void;
  onPrintRequest: () => void;
  /** "Download as Markdown"; null where the note is on this machine anyway. */
  onDownloadMarkdownRequest: (() => void) | null;
  onSearchRequest: () => void;
  onZenModeRequest: () => void;
};

const OPEN_AI_SETTINGS_VALUE = "__open-ai-settings__";

type ToggleButtonProps = {
  pressed: boolean;
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
};

function ToggleButton({
  pressed,
  label,
  title,
  onClick,
  disabled,
  children,
}: ToggleButtonProps) {
  return (
    <Toggle
      pressed={pressed}
      aria-label={label}
      title={title}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </Toggle>
  );
}

// The details sidebar is a view toggle rather than a document command, so its
// state lives in the editor settings store (and survives a restart) instead of
// travelling through Toolbar props.
function DetailsPanelToggle() {
  const { t } = useTranslation();
  const detailsPanelVisible = useEditorSettingsStore(
    (state) => state.detailsPanelVisible,
  );
  const setDetailsPanelVisible = useEditorSettingsStore(
    (state) => state.setDetailsPanelVisible,
  );

  return (
    <Toggle
      pressed={detailsPanelVisible}
      aria-label={t("toolbar.detailsPanel")}
      title={t("toolbar.detailsPanelTitle")}
      onClick={() => setDetailsPanelVisible(!detailsPanelVisible)}
    >
      <PanelRight />
    </Toggle>
  );
}

/* Phone and tablet: the single toolbar row a phone has cannot afford four
   AI buttons, and the model select plus thinking toggle were already folded
   away here. Model and thinking are visible one tap further in the AI
   settings dialog, so the menu carries the three AI *actions* instead and
   the trigger takes over the accent look of the buttons it replaces. */
function AiMobileMenu({
  isChatOpen,
  onAiRequest,
  onAiCheckRequest,
  onChatToggle,
  onAiSettingsRequest,
}: {
  isChatOpen: boolean;
  onAiRequest: () => void;
  onAiCheckRequest: () => void;
  onChatToggle: () => void;
  onAiSettingsRequest: () => void;
}) {
  const { t } = useTranslation();
  const model = useAiSettingsStore((state) => state.settings.model);

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            className="editor-toolbar__ai-button editor-toolbar__ai-settings-trigger"
            aria-label={t("toolbar.aiMenu")}
            title={t("toolbar.aiMenu")}
            data-unset={model ? undefined : "true"}
            data-testid="ai-menu"
            onMouseDown={(event) => {
              event.preventDefault();
            }}
          />
        }
      >
        <Sparkles fill="white" />
      </MenuTrigger>
      <MenuPortal>
        {/* The toolbar is at the bottom of the screen in this layout. */}
        <MenuPositioner side="top" align="start">
          <MenuPopup className="editor-toolbar__ai-settings-popup">
            <MenuItem onClick={onAiRequest}>
              <PawPrint className="size-4" />
              {t("toolbar.aiButton")}
            </MenuItem>
            <MenuItem onClick={onAiCheckRequest}>
              <SpellCheck className="size-4" />
              {t("toolbar.aiCheckButton")}
            </MenuItem>
            <MenuCheckboxItem
              checked={isChatOpen}
              onCheckedChange={onChatToggle}
              data-testid="open-chat"
            >
              <MessagesSquare className="size-4" />
              {t("chat.openButton")}
              <MenuCheckboxItemIndicator />
            </MenuCheckboxItem>
            <div className="editor-toolbar__menu-separator" role="separator" />
            <MenuItem onClick={onAiSettingsRequest}>
              {t("toolbar.aiOpenSettings")}
            </MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </MenuPortal>
    </Menu>
  );
}

function AiQuickSettings({
  onAiSettingsRequest,
}: {
  onAiSettingsRequest: () => void;
}) {
  const { t } = useTranslation();
  const settings = useAiSettingsStore((state) => state.settings);
  const updateSettings = useAiSettingsStore((state) => state.updateSettings);
  // The central store is the single source for the model list — the toolbar
  // deliberately keeps no fetch state of its own, so it can never show a
  // different (stale) list than the rest of the app.
  const models = useAiModelsStore((state) => state.models);
  const refreshModels = useAiModelsStore((state) => state.refreshModels);

  useEffect(() => {
    void refreshModels({
      provider: settings.provider,
      apiUrl: settings.apiUrl,
      apiKey: settings.apiKey,
    });
  }, [refreshModels, settings.provider, settings.apiUrl, settings.apiKey]);

  const thinkingEnabled = settings.thinkingMode !== "off";
  // The currently selected model stays selectable even if the endpoint
  // doesn't (currently) list it — otherwise the selection would silently flip.
  const options =
    settings.model && !models.includes(settings.model)
      ? [settings.model, ...models]
      : models;

  return (
    <>
      <select
        className="editor-toolbar__model-select"
        aria-label={t("toolbar.aiModel")}
        title={t("toolbar.aiModel")}
        value={settings.model}
        onChange={(event) => {
          const value = event.target.value;
          if (value === OPEN_AI_SETTINGS_VALUE) {
            onAiSettingsRequest();
            return;
          }
          updateSettings({ model: value });
        }}
      >
        {settings.model ? null : (
          <option value="" disabled>
            {t("toolbar.aiModelPlaceholder")}
          </option>
        )}
        <option value={OPEN_AI_SETTINGS_VALUE}>
          {t("toolbar.aiOpenSettings")}
        </option>
        {options.length > 0 ? (
          <optgroup label={t("toolbar.aiModelsGroup")}>
            {options.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
      <Toggle
        pressed={thinkingEnabled}
        className="ai-thinking-toggle"
        aria-label={t("toolbar.aiThinking")}
        title={
          thinkingEnabled
            ? t("toolbar.aiThinkingOn")
            : t("toolbar.aiThinkingOff")
        }
        onClick={() => {
          updateSettings({ thinkingMode: thinkingEnabled ? "off" : "default" });
        }}
      >
        <Brain />
      </Toggle>
    </>
  );
}

type MissingDictionary = {
  language: string;
  installCommand: string | null;
};

function EditorOptionsMenu({
  onPrintRequest,
  onDownloadMarkdownRequest,
}: {
  onPrintRequest: () => void;
  onDownloadMarkdownRequest: (() => void) | null;
}) {
  const { t, i18n } = useTranslation();
  const spellcheckEnabled = useEditorSettingsStore(
    (state) => state.spellcheckEnabled,
  );
  const setSpellcheckEnabled = useEditorSettingsStore(
    (state) => state.setSpellcheckEnabled,
  );
  const autoSaveEnabled = useEditorSettingsStore(
    (state) => state.autoSaveEnabled,
  );
  const setAutoSaveEnabled = useEditorSettingsStore(
    (state) => state.setAutoSaveEnabled,
  );
  const spellcheckShortcut = useShortcutLabel("toggleSpellcheck");
  const printShortcut = useShortcutLabel("printFile");
  const [missingDictionary, setMissingDictionary] =
    useState<MissingDictionary | null>(null);
  const { autoSave, spellcheck, printing } = platform.features;

  const handleSpellcheckChange = (checked: boolean) => {
    setSpellcheckEnabled(checked);

    if (!checked) {
      return;
    }

    const language = i18n.resolvedLanguage ?? i18n.language;

    void checkSpellcheckDictionary(language).then((status) => {
      if (!status.available) {
        setMissingDictionary({
          language,
          installCommand: status.installCommand,
        });
      }
    });
  };

  // Every entry depends on the shell; where none of them applies (the VS
  // Code editor) the menu itself goes.
  if (!autoSave && !spellcheck && !printing && !onDownloadMarkdownRequest) {
    return null;
  }

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label={t("toolbar.optionsMenu")}
              title={t("toolbar.optionsMenu")}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
            />
          }
        >
          <EllipsisVertical />
        </MenuTrigger>
        <MenuPortal>
          <MenuPositioner align="end">
            <MenuPopup>
              {autoSave ? (
                <MenuCheckboxItem
                  checked={autoSaveEnabled}
                  onCheckedChange={(checked) => setAutoSaveEnabled(checked)}
                  title={t("toolbar.autoSaveToggleTitle")}
                  data-testid="auto-save-toggle"
                >
                  {t("toolbar.autoSaveToggle")}
                  <MenuCheckboxItemIndicator />
                </MenuCheckboxItem>
              ) : null}
              {spellcheck ? (
                <MenuCheckboxItem
                  checked={spellcheckEnabled}
                  onCheckedChange={handleSpellcheckChange}
                >
                  {t("toolbar.spellcheckToggle")}
                  {spellcheckShortcut ? (
                    <MenuShortcut>{spellcheckShortcut}</MenuShortcut>
                  ) : null}
                  <MenuCheckboxItemIndicator />
                </MenuCheckboxItem>
              ) : null}
              {printing ? <PageLinesMenuItem /> : null}
              {printing ? (
                <MenuItem onClick={onPrintRequest}>
                  <Printer className="size-4" />
                  {t("toolbar.printButton")}
                  {printShortcut ? (
                    <MenuShortcut>{printShortcut}</MenuShortcut>
                  ) : null}
                </MenuItem>
              ) : null}
              {onDownloadMarkdownRequest ? (
                <MenuItem onClick={onDownloadMarkdownRequest}>
                  <FileDown className="size-4" />
                  {t("toolbar.downloadMarkdown")}
                </MenuItem>
              ) : null}
            </MenuPopup>
          </MenuPositioner>
        </MenuPortal>
      </Menu>

      {missingDictionary
        ? createPortal(
            <div className="spellcheck-toast" role="status">
              <div className="spellcheck-toast__body">
                <span>
                  {t("toolbar.spellcheckDictionaryMissing", {
                    code: missingDictionary.language,
                  })}
                </span>
                {missingDictionary.installCommand ? (
                  <code className="spellcheck-toast__command">
                    {missingDictionary.installCommand}
                  </code>
                ) : null}
              </div>
              <button
                type="button"
                className="spellcheck-toast__dismiss"
                aria-label={t("updateNotification.dismiss")}
                onClick={() => setMissingDictionary(null)}
              >
                <X aria-hidden="true" />
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// Sets a reminder on the block under the caret, or opens the one it has.
// Disabled where a reminder cannot go (a table cell, a code block, an empty
// line) and in a note that is locked for review.
function ReminderButton({
  editor,
  onRequest,
}: {
  editor: Editor;
  onRequest: () => void;
}) {
  const { t } = useTranslation();
  const shortcut = useShortcutLabel("reminder");
  const block = editor.isEditable ? findReminderBlock(editor.state) : null;
  const label = block?.reminder
    ? t("toolbar.reminderEdit")
    : t("toolbar.reminder");

  return (
    <Button
      type="button"
      size="icon-sm"
      variant="outline"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={!block}
      aria-pressed={Boolean(block?.reminder)}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onRequest}
    >
      {block?.reminder ? <BellRing /> : <BellPlus />}
    </Button>
  );
}

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;
type HeadingLevel = (typeof HEADING_LEVELS)[number];

const HEADING_ICONS: Record<
  HeadingLevel,
  ComponentType<{ className?: string }>
> = {
  1: Heading1,
  2: Heading2,
  3: Heading3,
  4: Heading4,
  5: Heading5,
  6: Heading6,
};

// Collapses the former H1–H3 buttons into a single dropdown that also offers
// H4–H6 and a "normal text" reset. The active block gets a trailing check.
function HeadingMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const activeLevel =
    HEADING_LEVELS.find((level) => editor.isActive("heading", { level })) ??
    null;
  const foldAllShortcut = useShortcutLabel("foldAllHeadings");
  const unfoldAllShortcut = useShortcutLabel("unfoldAllHeadings");
  const TriggerIcon = activeLevel ? HEADING_ICONS[activeLevel] : Heading;

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="editor-toolbar__heading-trigger"
            aria-label={t("toolbar.headingMenu")}
            title={t("toolbar.headingMenu")}
            data-active={activeLevel ? "true" : undefined}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
          />
        }
      >
        <TriggerIcon className="size-4" />
        <ChevronDown className="size-3 opacity-60" />
      </MenuTrigger>
      <MenuPortal>
        <MenuPositioner align="start">
          <MenuPopup>
            <MenuItem
              onClick={() => editor.chain().focus().setParagraph().run()}
            >
              <Pilcrow className="size-4" />
              {t("toolbar.paragraph")}
              {editor.isActive("paragraph") ? (
                <Check className="ml-auto size-4" />
              ) : null}
            </MenuItem>
            {HEADING_LEVELS.map((level) => {
              const Icon = HEADING_ICONS[level];

              return (
                <MenuItem
                  key={level}
                  title={`${t("common.keys.ctrl")}+${level}`}
                  onClick={() =>
                    editor.chain().focus().toggleHeading({ level }).run()
                  }
                >
                  <Icon className="size-4" />
                  {t(`toolbar.heading${level}`)}
                  {editor.isActive("heading", { level }) ? (
                    <Check className="ml-auto size-4" />
                  ) : null}
                </MenuItem>
              );
            })}
            <div className="editor-toolbar__menu-separator" role="separator" />
            <MenuItem
              onClick={() => {
                setAllHeadingsFolded(editor.view, true);
                editor.commands.focus();
              }}
            >
              <ChevronsDownUp className="size-4" />
              {t("toolbar.headingFoldAll")}
              {foldAllShortcut ? (
                <MenuShortcut>{foldAllShortcut}</MenuShortcut>
              ) : null}
            </MenuItem>
            <MenuItem
              onClick={() => {
                setAllHeadingsFolded(editor.view, false);
                editor.commands.focus();
              }}
            >
              <ChevronsUpDown className="size-4" />
              {t("toolbar.headingUnfoldAll")}
              {unfoldAllShortcut ? (
                <MenuShortcut>{unfoldAllShortcut}</MenuShortcut>
              ) : null}
            </MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </MenuPortal>
    </Menu>
  );
}

const CALLOUT_ICONS: Record<
  CalloutVariant,
  ComponentType<{ className?: string }>
> = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
  danger: OctagonAlert,
};

const CALLOUT_LABEL_KEYS: Record<CalloutVariant, string> = {
  success: "toolbar.calloutSuccess",
  info: "toolbar.calloutInfo",
  warning: "toolbar.calloutWarning",
  danger: "toolbar.calloutDanger",
};

// The image button. A mouse opens the file picker straight away, as it always
// did; a touch screen in the browser gets a choice first, because Android's
// photo picker behind a plain file input has no way to take a photo.
function ImageButton({
  onRequest,
}: {
  onRequest: (source?: ImageSource) => void;
}) {
  const { t } = useTranslation();
  const offerCamera = useCoarsePointer() && platform.features.cameraCapture;

  const buttonProps = {
    type: "button",
    size: "icon-sm",
    variant: "outline",
    "aria-label": t("toolbar.insertImage"),
    title: t("toolbar.insertImage"),
    onMouseDown: (event: ReactMouseEvent) => {
      event.preventDefault();
    },
  } as const;

  if (!offerCamera) {
    return (
      <Button {...buttonProps} onClick={() => onRequest("files")}>
        <ImagePlus />
      </Button>
    );
  }

  return (
    <Menu>
      <MenuTrigger render={<Button {...buttonProps} />}>
        <ImagePlus />
      </MenuTrigger>
      <MenuPortal>
        <MenuPositioner align="end">
          <MenuPopup>
            <MenuItem onClick={() => onRequest("files")}>
              <FolderOpen className="size-4" />
              {t("toolbar.imageFromFiles")}
            </MenuItem>
            <MenuItem onClick={() => onRequest("camera")}>
              <Camera className="size-4" />
              {t("toolbar.imageFromCamera")}
            </MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </MenuPortal>
    </Menu>
  );
}

// Dropdown next to the image button that inserts (or re-colors) a hint banner.
function CalloutMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const inCallout = editor.isActive("callout");
  const activeVariant = inCallout
    ? (editor.getAttributes("callout").variant as CalloutVariant | undefined)
    : undefined;

  const applyVariant = (variant: CalloutVariant) => {
    if (inCallout) {
      editor.chain().focus().updateAttributes("callout", { variant }).run();
    } else {
      editor.chain().focus().setCallout({ variant }).run();
    }
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={t("toolbar.calloutMenu")}
            title={t("toolbar.calloutMenu")}
            data-active={inCallout ? "true" : undefined}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
          />
        }
      >
        <Megaphone />
      </MenuTrigger>
      <MenuPortal>
        <MenuPositioner align="end">
          <MenuPopup>
            {CALLOUT_VARIANTS.map((variant) => {
              const Icon = CALLOUT_ICONS[variant];

              return (
                <MenuItem
                  key={variant}
                  className={`editor-toolbar__callout-item editor-toolbar__callout-item--${variant}`}
                  onClick={() => applyVariant(variant)}
                >
                  <Icon className="size-4" />
                  {t(CALLOUT_LABEL_KEYS[variant])}
                  {activeVariant === variant ? (
                    <Check className="ml-auto size-4" />
                  ) : null}
                </MenuItem>
              );
            })}
            <div className="editor-toolbar__menu-separator" role="separator" />
            <MenuItem
              disabled={!inCallout}
              onClick={() => editor.chain().focus().unsetCallout().run()}
            >
              <X className="size-4" />
              {t("toolbar.calloutRemove")}
            </MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </MenuPortal>
    </Menu>
  );
}

// Dropdown for expandable sections (<details>): insert one, choose whether a
// reader sees it expanded at first, remove it again.
function DetailsMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const shortcut = useShortcutLabel("insertDetails");
  const inDetails = editor.isActive("details");
  const openByDefault =
    inDetails && Boolean(editor.getAttributes("details").open);
  const title = shortcut
    ? `${t("toolbar.detailsMenu")} (${shortcut})`
    : t("toolbar.detailsMenu");

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={t("toolbar.detailsMenu")}
            title={title}
            data-active={inDetails ? "true" : undefined}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
          />
        }
      >
        <ListChevronsDownUp />
      </MenuTrigger>
      <MenuPortal>
        <MenuPositioner align="end">
          <MenuPopup>
            <MenuItem onClick={() => editor.chain().focus().setDetails().run()}>
              <ListChevronsDownUp className="size-4" />
              {t("toolbar.detailsInsert")}
              {shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null}
            </MenuItem>
            <MenuItem
              disabled={!inDetails}
              onClick={() =>
                editor
                  .chain()
                  .focus()
                  .setDetailsOpenByDefault(!openByDefault)
                  .run()
              }
            >
              <Check className={`size-4${openByDefault ? "" : " invisible"}`} />
              {t("toolbar.detailsOpenByDefault")}
            </MenuItem>
            <div className="editor-toolbar__menu-separator" role="separator" />
            <MenuItem
              disabled={!inDetails}
              onClick={() => editor.chain().focus().unsetDetails().run()}
            >
              <X className="size-4" />
              {t("toolbar.detailsRemove")}
            </MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </MenuPortal>
    </Menu>
  );
}

type ToolbarPart = "all" | "main" | "rare";

const TOOLBAR_EXPANDED_KEY = "scribedog-toolbar-expanded";

// Whether the VS Code toolbar shows every button. Kept in the webview's
// localStorage like the other view choices; the app's toolbar ignores it.
function useToolbarExpanded(): [boolean, (expanded: boolean) => void] {
  const [expanded, setExpandedState] = useState(() => {
    try {
      return window.localStorage.getItem(TOOLBAR_EXPANDED_KEY) === "1";
    } catch {
      return false;
    }
  });

  const setExpanded = (next: boolean) => {
    setExpandedState(next);

    try {
      window.localStorage.setItem(TOOLBAR_EXPANDED_KEY, next ? "1" : "0");
    } catch {
      // Not persisted: the choice then lasts until the editor is closed.
    }
  };

  return [expanded, setExpanded];
}

export function Toolbar({
  editor,
  onLinkRequest,
  onReminderRequest,
  onImageInsertRequest,
  onDrawingRequest,
  onAiRequest,
  onAiCheckRequest,
  onAiSettingsRequest,
  onPrintRequest,
  onDownloadMarkdownRequest,
  onSearchRequest,
  onZenModeRequest,
}: ToolbarProps) {
  const { t } = useTranslation();
  const [, forceRerender] = useState(0);
  const hasSelection = !editor.state.selection.empty;
  // On phone and tablet this button is the only chat toggle, so whether the
  // panel is open has to be readable from it.
  const isChatOpen = useChatStore((state) => state.isOpen);
  const aiFeaturesVisible = useEditorSettingsStore(
    (state) => state.aiFeaturesVisible,
  );
  const layout = useLayoutMode();

  // In the VS Code editor the toolbar is one row of the buttons used all the
  // time; the rest sits behind "...", or shows permanently once pinned.
  const vscodeShell = platform.kind === "vscode";
  const [expanded, setExpanded] = useToolbarExpanded();
  const compact = vscodeShell && !expanded;
  const [moreOpen, setMoreOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const moreGroupRef = useRef<HTMLDivElement | null>(null);

  // The buttons start where the page starts: the document column can be
  // narrower than the window (and centred), and a toolbar at the window's
  // edge would hang loose from the text. Measured, because the column's width
  // lives on the editor element and not where the toolbar can read it.
  useEffect(() => {
    const toolbar = toolbarRef.current;

    if (!vscodeShell || !toolbar) {
      return;
    }

    const surface = editor.view.dom;
    // The "..." panel ends where the "..." button ends: its right edge, as a
    // distance from the toolbar's right padding edge.
    const align = () => {
      const toolbarRect = toolbar.getBoundingClientRect();
      const offset = surface.getBoundingClientRect().left - toolbarRect.left;
      const more = moreGroupRef.current;
      const moreEnd = more
        ? toolbarRect.right - toolbar.clientLeft - more.getBoundingClientRect().right
        : 0;

      toolbar.style.setProperty("--toolbar-indent", `${Math.max(0, Math.round(offset))}px`);
      toolbar.style.setProperty("--toolbar-more-end", `${Math.max(0, Math.round(moreEnd))}px`);
    };
    const observer = new ResizeObserver(align);

    align();
    observer.observe(surface);
    observer.observe(toolbar);

    return () => {
      observer.disconnect();
    };
  }, [editor, vscodeShell, compact]);

  // The panel closes on Escape and on a press in the document. A press in a
  // menu or popover that a button of the panel opened must not close it, and
  // those render outside the document surface, so only the surface counts.
  useEffect(() => {
    if (!moreOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".editor-view__surface")
      ) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMoreOpen(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  // Undo/redo re-focus the editor so the caret lands on the reverted edit
  // and the user can keep typing. On a touch screen that focus call is what
  // raises the on-screen keyboard, which nobody asked for by tapping a
  // toolbar button: there the editor is focused only when it already was
  // (the keyboard is up anyway). The pointer type is remembered from the
  // press because the click event itself reports a mouse on Android.
  const historyPointerTypeRef = useRef("");
  const runHistory = (command: "undo" | "redo") => {
    const touch =
      historyPointerTypeRef.current === "touch" ||
      historyPointerTypeRef.current === "pen";
    const chain =
      touch && !editor.isFocused ? editor.chain() : editor.chain().focus();
    chain[command]().run();
  };

  // Indent controls act on the list item the cursor sits in; there is no
  // generic block indentation in a markdown document.
  const inList =
    editor.isActive("bulletList") ||
    editor.isActive("orderedList") ||
    editor.isActive("taskList");
  const listItemType = editor.isActive("taskList") ? "taskItem" : "listItem";
  const changeIndent = (direction: "increase" | "decrease") => {
    if (direction === "increase") {
      editor.chain().focus().sinkListItem(listItemType).run();
    } else {
      editor.chain().focus().liftListItem(listItemType).run();
    }
  };

  const highlighterMode = isHighlighterModeActive(editor.view);

  useEffect(() => {
    const rerender = () => {
      forceRerender((current) => current + 1);
    };

    editor.on("selectionUpdate", rerender);
    editor.on("transaction", rerender);

    return () => {
      editor.off("selectionUpdate", rerender);
      editor.off("transaction", rerender);
    };
  }, [editor]);

  const renderButtons = (part: ToolbarPart) => {
    const showMain = part !== "rare";
    const showRare = part !== "main";

    return (
      <>
        {showMain && aiFeaturesVisible ? (
          <>
            <div className="editor-toolbar__group editor-toolbar__group--ai">
              {layout !== "desktop" ? (
                <AiMobileMenu
                  isChatOpen={isChatOpen}
                  onAiRequest={onAiRequest}
                  onAiCheckRequest={onAiCheckRequest}
                  onChatToggle={() => useChatStore.getState().togglePanel()}
                  onAiSettingsRequest={onAiSettingsRequest}
                />
              ) : (
                <>
                  <Button
                    type="button"
                    size="icon-sm"
                    aria-label={t("toolbar.aiButton")}
                    title={t("toolbar.aiButtonTitle")}
                    className="editor-toolbar__ai-button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={onAiRequest}
                  >
                    <PawPrint />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    title={
                      hasSelection
                        ? t("toolbar.aiCheckButtonTitle")
                        : t("toolbar.aiCheckButtonTitleDocument")
                    }
                    aria-label={t("toolbar.aiCheckButton")}
                    className="editor-toolbar__ai-check-button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={onAiCheckRequest}
                  >
                    <SpellCheck />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    aria-label={t("chat.openButton")}
                    aria-pressed={isChatOpen}
                    title={`${t("chat.openButtonTitle")} (${t("common.keys.ctrl")}+${t("common.keys.shift")}+A)`}
                    className="editor-toolbar__chat-button"
                    data-testid="open-chat"
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => useChatStore.getState().togglePanel()}
                  >
                    <MessagesSquare />
                  </Button>
                  <AiQuickSettings onAiSettingsRequest={onAiSettingsRequest} />
                </>
              )}
            </div>

            <div className="editor-toolbar__separator" aria-hidden="true" />
          </>
        ) : null}

        <div className="editor-toolbar__group">
          {showMain ? (
            <>
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("toolbar.undo")}
                title={t("toolbar.undoTitle")}
                disabled={!editor.can().undo()}
                onPointerDown={(event) => {
                  historyPointerTypeRef.current = event.pointerType;
                }}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  runHistory("undo");
                }}
              >
                <Undo2 />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("toolbar.redo")}
                title={t("toolbar.redoTitle")}
                disabled={!editor.can().redo()}
                onPointerDown={(event) => {
                  historyPointerTypeRef.current = event.pointerType;
                }}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  runHistory("redo");
                }}
              >
                <Redo2 />
              </Button>
            </>
          ) : null}
        </div>

        <div className="editor-toolbar__separator" aria-hidden="true" />

        <div className="editor-toolbar__group">
          {showMain ? (
            <>
              <ToggleButton
                pressed={editor.isActive("bold")}
                label={t("toolbar.bold")}
                title={t("toolbar.boldTitle")}
                onClick={() => {
                  editor.chain().focus().toggleBold().run();
                }}
              >
                <Bold />
              </ToggleButton>
              <ToggleButton
                pressed={editor.isActive("italic")}
                label={t("toolbar.italic")}
                title={t("toolbar.italicTitle")}
                onClick={() => {
                  editor.chain().focus().toggleItalic().run();
                }}
              >
                <Italic />
              </ToggleButton>
            </>
          ) : null}
          {showRare ? (
            <>
              <ToggleButton
                pressed={editor.isActive("strike")}
                label={t("toolbar.strikethrough")}
                title={t("toolbar.strikethroughTitle")}
                onClick={() => {
                  editor.chain().focus().toggleStrike().run();
                }}
              >
                <Strikethrough />
              </ToggleButton>
              <ToggleButton
                pressed={editor.isActive("underline")}
                label={t("toolbar.underline")}
                title={t("toolbar.underlineTitle")}
                onClick={() => {
                  editor.chain().focus().toggleUnderline().run();
                }}
              >
                <Underline />
              </ToggleButton>
              <ToggleButton
                pressed={highlighterMode || editor.isActive("highlight")}
                label={t("toolbar.highlight")}
                title={
                  highlighterMode
                    ? t("toolbar.highlightModeTitle")
                    : t("toolbar.highlightTitle")
                }
                onClick={() => {
                  // With a selection the button is a plain format toggle like bold;
                  // without one it switches the marker tool on or off.
                  if (editor.state.selection.empty) {
                    editor.chain().focus().toggleHighlighterMode().run();
                  } else {
                    editor.chain().focus().toggleHighlight().run();
                  }
                }}
              >
                <Highlighter />
              </ToggleButton>
            </>
          ) : null}
        </div>

        <div className="editor-toolbar__separator" aria-hidden="true" />

        <div className="editor-toolbar__group">
          {showMain ? <HeadingMenu editor={editor} /> : null}
          {showRare ? (
            <>
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("toolbar.indentDecrease")}
                title={`${t("toolbar.indentDecrease")} (${t("common.keys.shift")}+Tab)`}
                disabled={!inList}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => changeIndent("decrease")}
              >
                <IndentDecrease />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("toolbar.indentIncrease")}
                title={`${t("toolbar.indentIncrease")} (Tab)`}
                disabled={!inList}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => changeIndent("increase")}
              >
                <IndentIncrease />
              </Button>
            </>
          ) : null}
        </div>

        <div className="editor-toolbar__separator" aria-hidden="true" />

        <div className="editor-toolbar__group">
          {showMain ? (
            <>
              <ToggleButton
                pressed={editor.isActive("bulletList")}
                label={t("toolbar.bulletList")}
                title={t("toolbar.bulletListTitle")}
                onClick={() => {
                  editor.chain().focus().toggleBulletList().run();
                }}
              >
                <List />
              </ToggleButton>
              <ToggleButton
                pressed={editor.isActive("orderedList")}
                label={t("toolbar.orderedList")}
                title={t("toolbar.orderedListTitle")}
                onClick={() => {
                  editor.chain().focus().toggleOrderedList().run();
                }}
              >
                <ListOrdered />
              </ToggleButton>
              <ToggleButton
                pressed={editor.isActive("taskList")}
                label={t("toolbar.taskList")}
                title={t("toolbar.taskListTitle")}
                onClick={() => {
                  editor.chain().focus().toggleTaskList().run();
                }}
              >
                <CheckSquare />
              </ToggleButton>
            </>
          ) : null}
        </div>

        <div className="editor-toolbar__separator" aria-hidden="true" />

        <div className="editor-toolbar__group">
          {showMain ? (
            <>
              <ToggleButton
                pressed={editor.isActive("code")}
                label={t("toolbar.inlineCode")}
                title={t("toolbar.inlineCodeTitle")}
                onClick={() => {
                  editor.chain().focus().toggleCode().run();
                }}
              >
                <Code />
              </ToggleButton>
            </>
          ) : null}
          {showRare ? (
            <>
              <ToggleButton
                pressed={editor.isActive("codeBlock")}
                label={t("toolbar.codeBlock")}
                title={t("toolbar.codeBlockTitle")}
                onClick={() => {
                  editor.chain().focus().toggleCodeBlock().run();
                }}
              >
                <Code2 />
              </ToggleButton>
              <ToggleButton
                pressed={editor.isActive("blockquote")}
                label={t("toolbar.blockquote")}
                title={t("toolbar.blockquoteTitle")}
                onClick={() => {
                  editor.chain().focus().toggleBlockquote().run();
                }}
              >
                <Quote />
              </ToggleButton>
            </>
          ) : null}
          {showMain ? (
            <>
              <ToggleButton
                pressed={editor.isActive("link")}
                label={t("toolbar.insertLink")}
                title={t("toolbar.insertLinkTitle")}
                onClick={onLinkRequest}
              >
                <Link2 />
              </ToggleButton>
            </>
          ) : null}
        </div>

        <div className="editor-toolbar__separator" aria-hidden="true" />

        <div className="editor-toolbar__group">
          {showMain ? (
            <>
              <TableGridPicker editor={editor} />
              {editor.isActive("table") ? <TableMenu editor={editor} /> : null}
            </>
          ) : null}
          {showRare ? (
            <>
              <EmojiPicker editor={editor} />
              <ImageButton onRequest={onImageInsertRequest} />
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("toolbar.insertDrawing")}
                title={t("toolbar.insertDrawing")}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={onDrawingRequest}
              >
                <PencilLine />
              </Button>
              <CalloutMenu editor={editor} />
              <DetailsMenu editor={editor} />
              {platform.features.printing ? (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={t("toolbar.pageBreak")}
                  title={`${t("toolbar.pageBreak")} (${t("common.keys.ctrl")}+${t("common.keys.enter")})`}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    editor.chain().focus().setPageBreak().run();
                  }}
                >
                  <SeparatorHorizontal />
                </Button>
              ) : null}
              {platform.features.reminders ? (
                <ReminderButton editor={editor} onRequest={onReminderRequest} />
              ) : null}
            </>
          ) : null}
        </div>

        {showMain ? (
          <>
            {/* View controls: on phone and tablet these live in the document
          header's menu (DocumentMenu), and the group is hidden with its
          separator (responsive.css). */}
            <div
              className="editor-toolbar__separator editor-toolbar__separator--view"
              aria-hidden="true"
            />

            <div className="editor-toolbar__group editor-toolbar__group--view">
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("findReplace.openButton")}
                title={t("findReplace.openButtonTitle")}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={onSearchRequest}
              >
                <Search />
              </Button>
              <DetailsPanelToggle />
              {platform.features.viewZoom ? <ZoomControl /> : null}
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t("toolbar.zenModeButton")}
                title={t("toolbar.zenModeButtonTitle")}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={onZenModeRequest}
              >
                <Focus />
              </Button>
              <EditorOptionsMenu
                onPrintRequest={onPrintRequest}
                onDownloadMarkdownRequest={onDownloadMarkdownRequest}
              />
            </div>
          </>
        ) : null}
      </>
    );
  };

  return (
    <div
      ref={toolbarRef}
      className={cn("editor-toolbar", compact && "editor-toolbar--compact")}
      aria-label={t("toolbar.formattingLabel")}
    >
      {renderButtons(compact ? "main" : "all")}
      {vscodeShell ? (
        <>
          <div className="editor-toolbar__separator" aria-hidden="true" />
          <div
            ref={moreGroupRef}
            className="editor-toolbar__group editor-toolbar__group--more"
          >
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label={
                expanded ? t("toolbar.fewerButtons") : t("toolbar.moreButtons")
              }
              title={
                expanded ? t("toolbar.fewerButtons") : t("toolbar.moreButtons")
              }
              aria-expanded={expanded ? true : moreOpen}
              data-active={!expanded && moreOpen ? "true" : undefined}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                if (expanded) {
                  setExpanded(false);
                } else {
                  setMoreOpen((open) => !open);
                }
              }}
            >
              {expanded ? <ChevronsLeft /> : <Ellipsis />}
            </Button>
          </div>
        </>
      ) : null}
      {compact && moreOpen ? (
        <div className="editor-toolbar__more-panel">
          {renderButtons("rare")}
          <div
            className="editor-toolbar__separator editor-toolbar__separator--pin"
            aria-hidden="true"
          />
          <div className="editor-toolbar__group editor-toolbar__group--pin">
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label={t("toolbar.showAllButtons")}
              title={t("toolbar.showAllButtons")}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                setExpanded(true);
                setMoreOpen(false);
              }}
            >
              <Pin />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
