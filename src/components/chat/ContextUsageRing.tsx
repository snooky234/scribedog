import { useMemo, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { useTranslation } from "react-i18next";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DEFAULT_CHAT_ASSISTANT_INSTRUCTION } from "@/lib/aiClient";
import {
  countMessagesOutsideWindow,
  formatTokenCount,
  latestContextUsage,
  summarizeContext,
  type ContextSummary
} from "@/lib/chat/contextUsage";
import { useAiSettingsStore } from "@/store/useAiSettingsStore";
import { getSelectedAssistant, useAssistantsStore } from "@/store/useAssistantsStore";
import { getActiveSession, useChatStore } from "@/store/useChatStore";

// Geometry of the ring, in the SVG's own units.
const SIZE = 20;
const STROKE = 2.5;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Ring({ summary, size }: { summary: ContextSummary | null; size: number }) {
  const ratio = summary?.ratio ?? 0;

  return (
    <svg
      className="context-ring__svg"
      width={size}
      height={size}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      aria-hidden="true"
    >
      <circle className="context-ring__track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} strokeWidth={STROKE} />
      {ratio > 0 ? (
        <circle
          className="context-ring__arc"
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          strokeWidth={STROKE}
          strokeDasharray={CIRCUMFERENCE}
          // At least a sliver, so a fresh 1 % is visibly "started", not empty.
          strokeDashoffset={CIRCUMFERENCE * (1 - Math.max(ratio, 0.03))}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        />
      ) : null}
    </svg>
  );
}

/**
 * The ring in the chat panel's control row: how much of the model's context
 * window the open chat fills. Hover gives the one-line figure, a click the
 * breakdown. The numbers are those of the last step the agent ran in this
 * chat (see src/lib/chat/contextUsage.ts), so a chat that has not had an
 * answer yet shows an empty ring and says so instead of guessing.
 */
export function ContextUsageRing() {
  const { t, i18n } = useTranslation();
  const session = useChatStore(getActiveSession);
  const contextLength = useAiSettingsStore((state) => state.settings.contextLength);
  const model = useAiSettingsStore((state) => state.settings.model);
  const instruction = useAssistantsStore((state) => getSelectedAssistant(state).instruction);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const messages = useMemo(() => session?.messages ?? [], [session]);
  const usage = useMemo(() => latestContextUsage(messages), [messages]);
  const summary = useMemo(() => (usage ? summarizeContext(usage, contextLength) : null), [usage, contextLength]);
  // Only worked out while the breakdown is open: it walks the whole history.
  const droppedMessages = useMemo(
    () =>
      popoverOpen && messages.length > 0
        ? countMessagesOutsideWindow(messages, instruction || DEFAULT_CHAT_ASSISTANT_INSTRUCTION, contextLength)
        : 0,
    [popoverOpen, messages, instruction, contextLength]
  );

  const locale = i18n.language;
  const tokens = (value: number) => formatTokenCount(value, locale);
  const approx = usage?.estimated ? "≈ " : "";

  const shortLabel = summary
    ? t("chat.context.short", {
        percent: `${approx}${summary.percent}`,
        used: tokens(summary.used),
        limit: tokens(summary.limit)
      })
    : t("chat.context.none", { limit: tokens(Math.max(1, Math.floor(contextLength))) });

  const level = summary?.level ?? "ok";

  return (
    <Popover.Root open={popoverOpen} onOpenChange={setPopoverOpen}>
      <Tooltip open={tooltipOpen && !popoverOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger
          delay={300}
          render={
            <Popover.Trigger
              render={
                <button
                  type="button"
                  className="context-ring"
                  data-level={level}
                  aria-label={shortLabel}
                />
              }
            />
          }
        >
          <Ring summary={summary} size={18} />
        </TooltipTrigger>
        <TooltipContent side="top">{shortLabel}</TooltipContent>
      </Tooltip>

      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={8} className="isolate z-50">
          <Popover.Popup className="context-details" data-level={level}>
            <div className="context-details__head">
              <Ring summary={summary} size={44} />
              <div className="context-details__headline">
                <Popover.Title className="context-details__title">{t("chat.context.title")}</Popover.Title>
                <span className="context-details__percent">
                  {summary ? `${approx}${summary.percent} %` : "–"}
                </span>
              </div>
            </div>

            {summary && usage ? (
              <>
                <dl className="context-details__rows">
                  <dt>{t("chat.context.used")}</dt>
                  <dd>
                    {approx}
                    {tokens(summary.used)}
                  </dd>
                  <dt className="context-details__sub">{t("chat.context.request")}</dt>
                  <dd className="context-details__sub">{tokens(usage.promptTokens)}</dd>
                  <dt className="context-details__sub">{t("chat.context.answer")}</dt>
                  <dd className="context-details__sub">{tokens(usage.outputTokens)}</dd>
                  <dt>{t("chat.context.free")}</dt>
                  <dd>{tokens(summary.free)}</dd>
                  <dt>{t("chat.context.limit")}</dt>
                  <dd>{tokens(summary.limit)}</dd>
                </dl>

                <p className="context-details__note">
                  {usage.estimated ? t("chat.context.sourceEstimated") : t("chat.context.sourceReported")}
                </p>

                {droppedMessages > 0 ? (
                  <p className="context-details__note context-details__note--warn">
                    {t("chat.context.dropped", { count: droppedMessages })}
                  </p>
                ) : summary.level !== "ok" ? (
                  <p className="context-details__note context-details__note--warn">{t("chat.context.nearlyFull")}</p>
                ) : null}
              </>
            ) : (
              <Popover.Description className="context-details__note">
                {t("chat.context.noneDetail")}
              </Popover.Description>
            )}

            <p className="context-details__footer">
              {model ? <span className="context-details__model">{model}</span> : null}
              <span>{t("chat.context.settingHint")}</span>
            </p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
