/**
 * copilotStreamEventHandler.ts — Thin state dispatcher for useCopilotStream SSE streams.
 *
 * All SSE parsing, metadata extraction, deduplication, and live-step accumulation
 * live in `../stream/copilotStreamProtocol.ts` (single SSOT).
 */

import { showToast } from "../../GlobalToast";
import { useCopilotStore } from "../../../store/copilotStore";
import { isPlainRecord } from "../../../utils/typeGuards";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import { extractTelemetryPatchFromSseEvent } from "../telemetry/telemetryTypes";
import type { AgentTurnSummary, CopilotLiveStep } from "../copilotToolHumanLabels";
import {
  createCopilotSseDedupeTracker,
  finalizeLiveSteps,
  mergeTaintedLabels,
  parseCopilotSseEvent,
  registerToolResultDedupe,
  registerToolStartDedupe,
  resolveToolLogCategory,
  resolveToolResultArgs,
  resolveToolResultDisplayMeta,
  upgradeUnnamedLiveStepCallId,
  upsertLiveStepFromConfirmation,
  upsertLiveStepFromStepNote,
  upsertLiveStepFromToolResult,
  upsertLiveStepFromToolStart,
  type ParsedConfirmationPayload,
  type ParsedToolResultPayload,
  type ParsedToolStartPayload,
} from "../stream/copilotStreamProtocol";
import type {
  ConfirmUiMessage,
  CopilotPhase,
  CopilotUiMessage,
  PendingConfirmation,
  ProactiveAlertCardData,
  ReactStepItem,
  ToolUiMessage,
  WhatsAppApprovalCard,
} from "./types";

function isReactStepItem(value: unknown): value is ReactStepItem {
  return (
    isPlainRecord(value) &&
    typeof value.id === "string" &&
    typeof value.stepNumber === "number" &&
    typeof value.title === "string" &&
    (value.status === "pending" ||
      value.status === "running" ||
      value.status === "done" ||
      value.status === "failed")
  );
}

function parseAlertUrgency(value: unknown): ProactiveAlertCardData["urgency"] {
  return value === "URGENT" || value === "CRITICAL" ? value : "NORMAL";
}

function parseAlertCategory(value: unknown): ProactiveAlertCardData["category"] {
  switch (value) {
    case "whatsapp_emergency":
    case "ztl_status":
    case "retention":
    case "gap_filler":
    case "emr_draft":
    case "clinical_alert":
    case "general_message":
      return value;
    default:
      return "clinical_alert";
  }
}

function parseAlertActions(value: unknown): ProactiveAlertCardData["actions"] {
  if (!Array.isArray(value)) return [];
  const actions: ProactiveAlertCardData["actions"] = [];
  for (const item of value) {
    if (!isPlainRecord(item) || typeof item.id !== "string" || typeof item.label !== "string") {
      continue;
    }
    const kind = item.kind === "primary" || item.kind === "danger" ? item.kind : "secondary";
    actions.push({
      id: item.id,
      label: item.label,
      kind,
      ...(typeof item.prompt === "string" ? { prompt: item.prompt } : {}),
      ...(typeof item.actionType === "string" ? { actionType: item.actionType } : {}),
      ...(isPlainRecord(item.payload) ? { payload: item.payload } : {}),
    });
  }
  return actions;
}

function parseWhatsAppApprovalCard(value: unknown): WhatsAppApprovalCard | undefined {
  if (!isPlainRecord(value) || typeof value.approvalId !== "string") return undefined;
  const channel =
    value.channel === "telegram" || value.channel === "sms" ? value.channel : "whatsapp";
  const status =
    value.status === "pending" ||
    value.status === "approved" ||
    value.status === "rejected" ||
    value.status === "sent"
      ? value.status
      : undefined;
  return {
    approvalId: value.approvalId,
    patientId: typeof value.patientId === "string" ? value.patientId : "",
    patientName: typeof value.patientName === "string" ? value.patientName : "",
    phone: typeof value.phone === "string" ? value.phone : "",
    intent: typeof value.intent === "string" ? value.intent : "",
    urgency: parseAlertUrgency(value.urgency),
    incomingSnippet: typeof value.incomingSnippet === "string" ? value.incomingSnippet : "",
    draftReply: typeof value.draftReply === "string" ? value.draftReply : "",
    channel,
    confidenceScore: typeof value.confidenceScore === "number" ? value.confidenceScore : 0,
    ...(typeof value.actionPrompt === "string" ? { actionPrompt: value.actionPrompt } : {}),
    ...(typeof value.createdAt === "string" ? { createdAt: value.createdAt } : {}),
    ...(status ? { status } : {}),
  };
}

function finishStreamingBlocks(prev: CopilotUiMessage[]): CopilotUiMessage[] {
  return prev.map((m) =>
    (m.kind === "text" || m.kind === "thinking") && m.streaming
      ? { ...m, streaming: false }
      : m,
  );
}

function syncFileDiffPreview(toolName: string, args: Record<string, unknown>, applied: boolean): void {
  if (toolName.includes("replace_file") || toolName.includes("edit_file")) {
    useCopilotStore.getState().setActiveDiff({
      id: `diff-${Date.now()}`,
      title: "Правка файла на ПК",
      targetEntity: String(args.targetFile || args.path || args.filePath || "Файл на ПК"),
      beforeText: String(args.targetContent || args.target || ""),
      afterText: String(args.replacementContent || args.replacement || ""),
      applied,
    });
  } else if (toolName.includes("write_clinical_file") || toolName.includes("write_file")) {
    useCopilotStore.getState().setActiveDiff({
      id: `diff-${Date.now()}`,
      title: "Запись файла на ПК",
      targetEntity: String(args.targetFile || args.path || args.filePath || "Файл на ПК"),
      beforeText: "Файл отсутствует или перезаписывается",
      afterText: typeof args.content === "string" ? args.content : JSON.stringify(args.content, null, 2),
      applied,
    });
  }
}

export interface StreamEventHandlerParams {
  apiBaseUrl: string;
  setPhase: (phase: CopilotPhase) => void;
  setMessages: React.Dispatch<React.SetStateAction<CopilotUiMessage[]>>;
  setPending: (pending: PendingConfirmation | null) => void;
  setProactiveAlerts: React.Dispatch<React.SetStateAction<ProactiveAlertCardData[]>>;
  setWhatsappHitLCards: React.Dispatch<React.SetStateAction<WhatsAppApprovalCard[]>>;
  cacheNames: (toolName: string, result: unknown, args?: Record<string, unknown>) => void;
  onLiveStepsChange?: ((steps: CopilotLiveStep[]) => void) | undefined;
  onSessionResolved?: ((sessionId: string) => void) | undefined;
  onRunStarted?: ((runId: string) => void) | undefined;
  onTaintedLabelsDetected?: ((labels: readonly string[]) => void) | undefined;
  onPlanUpdated?: ((plan: unknown) => void) | undefined;
}

export function createStreamEventHandler(params: StreamEventHandlerParams) {
  const {
    setPhase,
    setMessages,
    setPending,
    setProactiveAlerts,
    setWhatsappHitLCards,
    cacheNames,
    onLiveStepsChange,
    onSessionResolved,
    onRunStarted,
    onTaintedLabelsDetected,
    onPlanUpdated,
  } = params;

  const tracker = createCopilotSseDedupeTracker();
  const pendingQueue: PendingConfirmation[] = [];
  const seenConfirmationCallIds = new Set<string>();
  let liveSteps: CopilotLiveStep[] = [];
  let latestTurnSummary: AgentTurnSummary | undefined;
  let lastPendingToolName = "";

  const enqueueConfirmation = (cMsg: ConfirmUiMessage) => {
    if (seenConfirmationCallIds.has(cMsg.callId)) {
      return;
    }
    seenConfirmationCallIds.add(cMsg.callId);
    setMessages((prev) => {
      if (prev.some((m) => m.kind === "confirmation" && m.callId === cMsg.callId)) {
        return prev;
      }
      return [...prev, cMsg];
    });
    pendingQueue.push({ callId: cMsg.callId, name: cMsg.name, args: cMsg.args });
    if (pendingQueue.length === 1) {
      setPending(pendingQueue[0] ?? { callId: cMsg.callId, name: cMsg.name, args: cMsg.args });
      syncFileDiffPreview(cMsg.name, cMsg.args, false);
    }
  };

  const emitLiveSteps = () => {
    onLiveStepsChange?.([...liveSteps]);
  };

  const applyToolStart = (payload: ParsedToolStartPayload, eventType: string) => {
    setPhase("working");
    setMessages((prev) =>
      prev.map((m) => (m.kind === "thinking" && m.streaming ? { ...m, streaming: false } : m)),
    );
    const dedupe = registerToolStartDedupe(tracker, payload, eventType);
    if (dedupe.isDuplicate) {
      if (dedupe.upgradedCallId) {
        const nextId = dedupe.upgradedCallId;
        liveSteps = upgradeUnnamedLiveStepCallId(liveSteps, payload.toolName, nextId);
        emitLiveSteps();
        setMessages((prev) =>
          prev.map((m) =>
            m.kind === "tool" && m.status === "running" && m.name === payload.toolName && m.callId !== nextId
              ? { ...m, callId: nextId }
              : m,
          ),
        );
      }
      return;
    }

    liveSteps = upsertLiveStepFromToolStart(liveSteps, payload);
    emitLiveSteps();

    const toolMsg: ToolUiMessage = {
      kind: "tool",
      callId: payload.callId,
      name: payload.toolName,
      status: "running",
      args: payload.args,
      ...(payload.domain ? { domain: payload.domain } : {}),
      ...(payload.action ? { action: payload.action } : {}),
      ...(payload.summaryRu ? { summaryRu: payload.summaryRu } : {}),
    };
    setMessages((prev) => [...prev, toolMsg]);

    useCopilotStore.getState().addToolLog({
      toolName: payload.toolName,
      category: resolveToolLogCategory(payload.humanMeta.category),
      status: "running",
      args: payload.args,
      resultSummary: payload.humanMeta.inProgressRu,
    });
  };

  const applyToolResult = (
    payload: ParsedToolResultPayload,
    eventType: string,
    rawData: Record<string, unknown>,
  ) => {
    const toolArgs = resolveToolResultArgs(tracker, payload);
    const displayMeta = resolveToolResultDisplayMeta(payload, toolArgs, rawData);

    liveSteps = upsertLiveStepFromToolResult(liveSteps, {
      payload,
      domain: displayMeta.domain,
      action: displayMeta.action,
      humanMeta: displayMeta.humanMeta,
      resultSummaryRu: displayMeta.resultSummaryRu,
    });
    emitLiveSteps();

    const dedupe = registerToolResultDedupe(tracker, payload, eventType);
    const resolvedToolMsgStatus: ToolUiMessage["status"] = payload.isAwaitingConfirm
      ? "confirmation_required"
      : payload.isOk
        ? "done"
        : "failed";

    setMessages((prev) => {
      let matched = false;
      const patchMsg = (m: CopilotUiMessage): CopilotUiMessage => {
        if (m.kind !== "tool") return m;
        matched = true;
        return {
          ...m,
          status: resolvedToolMsgStatus,
          result: payload.result,
          ok: payload.isOk,
          ...(payload.durationMs !== undefined ? { durationMs: payload.durationMs } : {}),
          ...(displayMeta.resultSummaryRu ? { summaryRu: displayMeta.resultSummaryRu } : {}),
          ...(displayMeta.domain ? { domain: displayMeta.domain } : {}),
          ...(displayMeta.action ? { action: displayMeta.action } : {}),
        };
      };
      const updated = prev.map((m) =>
        !matched &&
        m.kind === "tool" &&
        m.status === "running" &&
        ((payload.hasExplicitCallId && m.callId === payload.callId) ||
          (!payload.hasExplicitCallId && payload.toolName && m.name === payload.toolName))
          ? patchMsg(m)
          : m,
      );
      if (!matched && payload.toolName) {
        return prev.map((m) =>
          !matched && m.kind === "tool" && m.status === "running" && m.name === payload.toolName
            ? patchMsg(m)
            : m,
        );
      }
      return updated;
    });

    if (dedupe.isDuplicate) return;

    useCopilotStore.getState().addToolLog({
      toolName: payload.toolName || "tool",
      category: resolveToolLogCategory(displayMeta.humanMeta.category),
      status: payload.isAwaitingConfirm ? "pending" : payload.isOk ? "success" : "rejected",
      args: toolArgs,
      ...(payload.durationMs !== undefined ? { durationMs: payload.durationMs } : {}),
      resultSummary:
        displayMeta.resultSummaryRu ||
        (payload.isAwaitingConfirm
          ? "Ожидает подтверждения"
          : payload.isOk
            ? displayMeta.humanMeta.doneRu
            : "Ошибка выполнения"),
    });

    if (payload.isAwaitingConfirm) {
      const resRec = isPlainRecord(payload.result) ? payload.result : undefined;
      const confirmCallId = payload.hasExplicitCallId
        ? payload.callId
        : (typeof resRec?.callId === "string" && resRec.callId.trim()) || `act-${Date.now()}`;
      const confirmToolName = payload.toolName || lastPendingToolName || "action";
      const confirmArgs =
        isPlainRecord(resRec?.args) && Object.keys(resRec.args).length > 0
          ? resRec.args
          : toolArgs;
      lastPendingToolName = confirmToolName;
      enqueueConfirmation({
        kind: "confirmation",
        callId: confirmCallId,
        name: confirmToolName,
        args: confirmArgs,
      });
      return;
    }

    if (payload.isOk) {
      syncFileDiffPreview(payload.toolName, toolArgs, true);
      if (payload.toolName) {
        cacheNames(payload.toolName, payload.result, toolArgs);
        executeCopilotToolSideEffects({
          toolName: payload.toolName,
          args: toolArgs,
          result: payload.result,
          ok: true,
        });
      }
    }
  };

  const applyConfirmation = (payload: ParsedConfirmationPayload) => {
    lastPendingToolName = payload.toolName;
    liveSteps = upsertLiveStepFromConfirmation(liveSteps, payload);
    emitLiveSteps();
    enqueueConfirmation({
      kind: "confirmation",
      callId: payload.callId,
      name: payload.toolName,
      args: payload.args,
    });
  };

  return (event: string, data: Record<string, unknown>) => {
    const parsed = parseCopilotSseEvent(event, data, {
      defaultToolName: "tool",
      fallbackToolName: lastPendingToolName,
    });
    const telemetryPatch = extractTelemetryPatchFromSseEvent(parsed.eventType, data);
    if (telemetryPatch) {
      useCopilotStore.getState().updateTelemetry(telemetryPatch);
    }
    if (parsed.meta.sessionId && tracker.lastSessionId !== parsed.meta.sessionId) {
      tracker.lastSessionId = parsed.meta.sessionId;
      onSessionResolved?.(parsed.meta.sessionId);
    }
    if (parsed.meta.runId && tracker.lastRunId !== parsed.meta.runId) {
      tracker.lastRunId = parsed.meta.runId;
      onRunStarted?.(parsed.meta.runId);
    }
    if (parsed.meta.undoBatch && tracker.lastUndoBatchId !== parsed.meta.undoBatch.undoBatchId) {
      tracker.lastUndoBatchId = parsed.meta.undoBatch.undoBatchId;
      useCopilotStore.getState().registerUndoBatch(parsed.meta.undoBatch);
    }
    if (parsed.meta.taintedLabels.length > 0) {
      const merged = mergeTaintedLabels(tracker.taintedLabels, parsed.meta.taintedLabels);
      if (merged.added) {
        for (const label of merged.merged) tracker.taintedLabels.add(label);
        onTaintedLabelsDetected?.(merged.merged);
      }
    }

    const { body } = parsed;
    switch (body.kind) {
      case "compact_triggered":
        showToast(body.noticeRu, "info");
        setPhase("thinking");
        return;
      case "thought":
        setPhase("thinking");
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.kind === "thinking" && last.streaming) {
            return [...prev.slice(0, -1), { ...last, text: last.text + body.text }];
          }
          return [...prev, { kind: "thinking", text: body.text, streaming: true }];
        });
        return;
      case "step_note": {
        const res = upsertLiveStepFromStepNote(liveSteps, body.payload);
        if (res.added) {
          liveSteps = res.steps;
          emitLiveSteps();
        }
        return;
      }
      case "turn_summary":
        if (body.summary) latestTurnSummary = body.summary;
        return;
      case "status":
        if (body.statusText) setPhase("thinking");
        return;
      case "token":
        setPhase("writing");
        setMessages((prev) => {
          const finalizedPrev = prev.map((m) =>
            m.kind === "thinking" && m.streaming ? { ...m, streaming: false } : m,
          );
          const last = finalizedPrev[finalizedPrev.length - 1];
          if (last && last.kind === "text" && last.role === "assistant" && last.streaming) {
            return [...finalizedPrev.slice(0, -1), { ...last, text: last.text + body.text }];
          }
          return [
            ...finalizedPrev,
            { kind: "text", role: "assistant", text: body.text, streaming: true },
          ];
        });
        return;
      case "tool_start":
        applyToolStart(body.payload, parsed.eventType);
        return;
      case "tool_result":
        applyToolResult(body.payload, parsed.eventType, data);
        return;
      case "confirmation_required":
        applyConfirmation(body.payload);
        return;
      case "react_steps": {
        const rData = body.data;
        const steps: ReactStepItem[] = Array.isArray(rData.steps)
          ? rData.steps.filter(isReactStepItem)
          : [];
        const title = typeof rData.title === "string" ? rData.title : undefined;
        const isComplete = typeof rData.isComplete === "boolean" ? rData.isComplete : false;
        const currentStepIndex =
          typeof rData.currentStepIndex === "number" ? rData.currentStepIndex : undefined;
        const totalDurationMs =
          typeof rData.totalDurationMs === "number" ? rData.totalDurationMs : undefined;
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.kind === "react_steps") {
            return [
              ...prev.slice(0, -1),
              { ...last, steps, title: title || last.title, isComplete, currentStepIndex, totalDurationMs },
            ];
          }
          return [...prev, { kind: "react_steps", title, steps, isComplete, currentStepIndex, totalDurationMs }];
        });
        return;
      }
      case "proactive_alert": {
        const raw: Record<string, unknown> = isPlainRecord(body.data.data) ? body.data.data : body.data;
        if (typeof raw.id !== "string") return;
        const alertData: ProactiveAlertCardData = {
          id: raw.id,
          urgency: parseAlertUrgency(raw.urgency),
          title: String(raw.title || "Оповещение"),
          subtitle: typeof raw.subtitle === "string" ? raw.subtitle : undefined,
          description: String(raw.description || ""),
          timestamp: String(raw.timestamp || new Date().toISOString()),
          patientId: typeof raw.patientId === "string" ? raw.patientId : null,
          patientName: typeof raw.patientName === "string" ? raw.patientName : null,
          patientPhone: typeof raw.patientPhone === "string" ? raw.patientPhone : null,
          category: parseAlertCategory(raw.category),
          actions: parseAlertActions(raw.actions),
          data: isPlainRecord(raw.data) ? raw.data : undefined,
        };
        setProactiveAlerts((prev) =>
          prev.some((a) => a.id === alertData.id) ? prev : [alertData, ...prev],
        );
        const hitl = parseWhatsAppApprovalCard(alertData.data?.approvalCard);
        if (hitl?.approvalId) {
          setWhatsappHitLCards((prev) =>
            prev.some((c) => c.approvalId === hitl.approvalId) ? prev : [hitl, ...prev],
          );
        }
        return;
      }
      case "proactive_alert_resolved":
        setWhatsappHitLCards((prev) =>
          prev.map((c) => (c.approvalId === body.id ? { ...c, status: body.status } : c)),
        );
        setProactiveAlerts((prev) =>
          prev.filter((a) => a.id !== `alert_hitl_${body.id}` && a.data?.approvalId !== body.id),
        );
        return;
      case "proactive_alert_dismissed":
        setProactiveAlerts((prev) => prev.filter((a) => a.id !== body.alertId));
        return;
      case "plan_updated":
        if (body.plan !== undefined) onPlanUpdated?.(body.plan);
        return;
      case "done": {
        if (body.payload.hasPlan) onPlanUpdated?.(body.payload.plan);
        const finalizedSteps = finalizeLiveSteps(liveSteps);
        if (finalizedSteps.length > 0) {
          liveSteps = finalizedSteps;
          onLiveStepsChange?.(finalizedSteps);
        }
        const resolvedSummary = body.payload.turnSummary ?? latestTurnSummary;
        setPhase(null);
        setMessages((prev) => {
          const next = finishStreamingBlocks(prev);
          let hasAssistantText = false;
          for (let idx = next.length - 1; idx >= 0; idx -= 1) {
            const item = next[idx];
            if (item && item.kind === "text" && item.role === "assistant") {
              hasAssistantText = true;
              const nextText = item.text || body.payload.text || "";
              if (finalizedSteps.length > 0 || resolvedSummary || nextText !== item.text) {
                next[idx] = {
                  ...item,
                  text: nextText,
                  ...(finalizedSteps.length > 0 ? { executedSteps: finalizedSteps } : {}),
                  ...(resolvedSummary ? { turnSummary: resolvedSummary } : {}),
                };
              }
              break;
            }
          }
          if (!hasAssistantText && body.payload.text) {
            next.push({
              kind: "text",
              role: "assistant",
              text: body.payload.text,
              streaming: false,
              ...(finalizedSteps.length > 0 ? { executedSteps: finalizedSteps } : {}),
              ...(resolvedSummary ? { turnSummary: resolvedSummary } : {}),
            });
          }
          return next;
        });
        return;
      }
      case "budget_exceeded":
        setPhase(null);
        setMessages((prev) => [
          ...finishStreamingBlocks(prev),
          { kind: "text", role: "assistant", text: body.messageRu, streaming: false },
        ]);
        return;
      case "error":
        setPhase(null);
        setMessages((prev) => [
          ...finishStreamingBlocks(prev),
          { kind: "text", role: "assistant", text: body.payload.displayMessage, streaming: false },
        ]);
        return;
      case "unknown":
        return;
    }
  };
}
