/**
 * copilotStreamEventHandler.ts — Event parser and state dispatcher for Copilot SSE streams.
 *
 * Compliance:
 * - Mandate 8b: Subcomponent <= 250 lines.
 * - Dispatches thinking, tokens, tool results, and HITL confirmations.
 */

import { isValidUuid } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { useCopilotStore } from "../../../store/copilotStore";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import { extractTelemetryPatchFromSseEvent } from "../telemetry/telemetryTypes";
import {
  type AgentTurnSummary,
  type CopilotLiveStep,
  extractStepResultSummaryRu,
  parseAgentStepOutcome,
  parseAgentTurnSummary,
  resolveToolHumanLabel,
  sanitizeHumanStepText,
} from "../copilotToolHumanLabels";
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

export interface StreamEventHandlerParams {
  apiBaseUrl: string;
  setPhase: (phase: CopilotPhase) => void;
  setMessages: React.Dispatch<React.SetStateAction<CopilotUiMessage[]>>;
  setPending: (pending: PendingConfirmation | null) => void;
  setProactiveAlerts: React.Dispatch<React.SetStateAction<ProactiveAlertCardData[]>>;
  setWhatsappHitLCards: React.Dispatch<React.SetStateAction<WhatsAppApprovalCard[]>>;
  cacheNames: (toolName: string, result: unknown, args?: Record<string, unknown>) => void;
  onLiveStepsChange?: ((steps: CopilotLiveStep[]) => void) | undefined;
}

export function createStreamEventHandler(params: StreamEventHandlerParams) {
  const {
    apiBaseUrl,
    setPhase,
    setMessages,
    setPending,
    setProactiveAlerts,
    setWhatsappHitLCards,
    cacheNames,
    onLiveStepsChange,
  } = params;

  const completedToolKeys = new Set<string>();
  const startedToolKeys = new Set<string>();
  const argsByCallId = new Map<string, Record<string, unknown>>();
  const liveSteps: CopilotLiveStep[] = [];
  let latestTurnSummary: AgentTurnSummary | undefined;

  const emitLiveSteps = () => {
    onLiveStepsChange?.([...liveSteps]);
  };

  return (event: string, data: Record<string, unknown>) => {
    const telemetryPatch = extractTelemetryPatchFromSseEvent(event, data);
    if (telemetryPatch) {
      useCopilotStore.getState().updateTelemetry(telemetryPatch);
    }
    if (event === "compact_triggered") {
      showToast("Контекст сжат, освобождено место для новых шагов", "info");
      setPhase("thinking");
      return;
    }
    if (event === "thought" || event === "thinking" || event === "reasoning") {
      setPhase("thinking");
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.kind === "thinking" && last.streaming) {
          return [
            ...prev.slice(0, -1),
            { ...last, text: last.text + String(data.text || "") },
          ];
        }
        return [
          ...prev,
          {
            kind: "thinking",
            text: String(data.text || ""),
            streaming: true,
          },
        ];
      });
    } else if (event === "step_note" && typeof data.text === "string") {
      const noteText = sanitizeHumanStepText(data.text);
      if (noteText) {
        const iterationNum = typeof data.iteration === "number" ? data.iteration : 1;
        liveSteps.push({
          id: `step-note-${iterationNum}-${liveSteps.length}`,
          kind: "note",
          toolName: "step_note",
          category: "system",
          labelInProgressRu: noteText,
          labelDoneRu: noteText,
          narrationRu: noteText,
          iteration: iterationNum,
          status: "done",
          startedAtMs: Date.now(),
        });
        emitLiveSteps();
      }
    } else if (event === "turn_summary") {
      const parsedSummary = parseAgentTurnSummary(data.summary ?? data);
      if (parsedSummary) {
        latestTurnSummary = parsedSummary;
      }
    } else if (event === "status") {
      const statusText = sanitizeHumanStepText(
        readOptionalStringProp(data, "summaryRu") ??
          readOptionalStringProp(data, "message") ??
          readOptionalStringProp(data, "text"),
      );
      if (statusText) {
        setPhase("thinking");
      }
    } else if (event === "token" || event === "delta") {
      setPhase("writing");
      setMessages((prev) => {
        // Mark any streaming thinking blocks as finished
        const finalizedPrev = prev.map((m) =>
          m.kind === "thinking" && m.streaming ? { ...m, streaming: false } : m,
        );
        const last = finalizedPrev[finalizedPrev.length - 1];
        if (last && last.kind === "text" && last.role === "assistant" && last.streaming) {
          return [
            ...finalizedPrev.slice(0, -1),
            { ...last, text: last.text + String(data.text || "") },
          ];
        }
        return [
          ...finalizedPrev,
          {
            kind: "text",
            role: "assistant",
            text: String(data.text || ""),
            streaming: true,
          },
        ];
      });
    } else if (event === "tool_call" || event === "tool_start" || event === "tool_call_started") {
      setPhase("working");
      setMessages((prev) =>
        prev.map((m) =>
          m.kind === "thinking" && m.streaming ? { ...m, streaming: false } : m,
        ),
      );
      const toolName = String(data.toolName || data.name || data.tool || "tool");
      const rawCallId = data.callId ?? data.call_id;
      const callId = rawCallId ? String(rawCallId) : `${toolName}-${Date.now()}`;
      const toolArgs: Record<string, unknown> = isPlainRecord(data.args)
        ? data.args
        : isPlainRecord(data.arguments)
          ? data.arguments
          : {};
      if (rawCallId && Object.keys(toolArgs).length > 0) {
        argsByCallId.set(String(rawCallId), toolArgs);
      }
      const dedupeKey = rawCallId ? String(rawCallId) : toolName;
      if ((event === "tool_call_started" || event === "tool_start") && startedToolKeys.has(dedupeKey)) {
        return;
      }
      if (event === "tool_start" && startedToolKeys.has(toolName)) {
        startedToolKeys.add(dedupeKey);
        setMessages((prev) =>
          prev.map((m) => (m.kind === "tool" && m.status === "running" && m.name === toolName && m.callId !== callId ? { ...m, callId } : m)),
        );
        return;
      }
      startedToolKeys.add(dedupeKey);
      if (rawCallId) {
        startedToolKeys.add(toolName);
      }
      const evDomain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(toolArgs, "domain");
      const evAction = readOptionalStringProp(data, "action") ?? readOptionalStringProp(toolArgs, "action");
      const evSummaryRu = readOptionalStringProp(data, "summaryRu") ?? readOptionalStringProp(data, "descriptionRu");
      const humanMeta = resolveToolHumanLabel(toolName, {
        domain: evDomain,
        action: evAction,
        args: toolArgs,
        summaryRu: evSummaryRu,
      });
      const evNarrationRaw = readOptionalStringProp(data, "narrationRu");
      const evNarrationRu = evNarrationRaw ? sanitizeHumanStepText(evNarrationRaw) : undefined;
      const stepIdx = liveSteps.findIndex((s) => s.id === callId);
      const existingStartStep = stepIdx >= 0 ? liveSteps[stepIdx] : undefined;
      const nextLiveStep: CopilotLiveStep = {
        id: callId,
        kind: "tool",
        toolName,
        ...(evDomain ? { domain: evDomain } : {}),
        ...(evAction ? { action: evAction } : {}),
        category: humanMeta.category,
        labelInProgressRu: humanMeta.inProgressRu,
        labelDoneRu: humanMeta.doneRu,
        ...(evNarrationRu || existingStartStep?.narrationRu
          ? { narrationRu: evNarrationRu || existingStartStep?.narrationRu }
          : {}),
        status: "running",
        startedAtMs: existingStartStep ? existingStartStep.startedAtMs : Date.now(),
        ...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
      };
      if (stepIdx >= 0) {
        liveSteps[stepIdx] = nextLiveStep;
      } else {
        liveSteps.push(nextLiveStep);
      }
      emitLiveSteps();

      const toolMsg: ToolUiMessage = {
        kind: "tool",
        callId,
        name: toolName,
        status: "running",
        args: toolArgs,
        ...(evDomain ? { domain: evDomain } : {}),
        ...(evAction ? { action: evAction } : {}),
        ...(evSummaryRu ? { summaryRu: evSummaryRu } : {}),
      };
      setMessages((prev) => [...prev, toolMsg]);

      const category = humanMeta.category === "desktop"
        ? "workstation"
        : humanMeta.category === "finance"
          ? "financial"
          : "clinical";
      useCopilotStore.getState().addToolLog({
        toolName,
        category,
        status: "running",
        args: toolArgs,
        resultSummary: humanMeta.inProgressRu,
      });
    } else if (event === "tool_result" || event === "tool_end" || event === "tool_call_finished") {
      const rawCallId = data.callId ?? data.call_id;
      const toolName = String(data.toolName || data.name || data.tool || "");
      const callId = rawCallId ? String(rawCallId) : "";
      const res = data.result;
      const resRec = isPlainRecord(res) ? res : null;
      const isAwaitingConfirm = Boolean(
        resRec?.status === "confirmation_required" ||
          resRec?.confirmationRequired === true ||
          resRec?.requiresConfirmation === true ||
          data.status === "confirmation_required" ||
          data.status === "awaiting_confirm",
      );
      const isOk = Boolean(
        !isAwaitingConfirm &&
          data.ok !== false &&
          data.status !== "failed" &&
          resRec?.success !== false &&
          resRec?.ok !== false,
      );
      const directToolArgs: Record<string, unknown> = isPlainRecord(data.args)
        ? data.args
        : isPlainRecord(data.arguments)
          ? data.arguments
          : {};
      const cachedStartArgs = callId ? argsByCallId.get(callId) : undefined;
      const toolArgs: Record<string, unknown> =
        Object.keys(directToolArgs).length > 0 ? directToolArgs : (cachedStartArgs ?? {});
      const evDomain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(toolArgs, "domain");
      const evAction = readOptionalStringProp(data, "action") ?? readOptionalStringProp(toolArgs, "action");
      const explicitDurationMs =
        typeof data.durationMs === "number" && Number.isFinite(data.durationMs) && data.durationMs >= 0
          ? Math.round(data.durationMs)
          : undefined;
      const humanMeta = resolveToolHumanLabel(toolName, {
        domain: evDomain,
        action: evAction,
        args: toolArgs,
        summaryRu: readOptionalStringProp(data, "summaryRu"),
      });
      const stepOutcome = parseAgentStepOutcome(data.stepOutcome);
      const resultSummaryRu = stepOutcome?.whatDoneRu ?? extractStepResultSummaryRu(data, res, isOk);

      let stepIdx = callId ? liveSteps.findIndex((s) => s.id === callId) : -1;
      if (stepIdx < 0 && toolName) {
        for (let idx = liveSteps.length - 1; idx >= 0; idx -= 1) {
          const item = liveSteps[idx];
          if (item && item.toolName === toolName && item.status === "running") {
            stepIdx = idx;
            break;
          }
        }
      }
      const matchedLiveStep = stepIdx >= 0 ? liveSteps[stepIdx] : undefined;
      const resolvedLiveStepStatus: CopilotLiveStep["status"] =
        isAwaitingConfirm || (matchedLiveStep?.status === "awaiting_confirm" && resRec?.status === "confirmation_required")
          ? "awaiting_confirm"
          : isOk
            ? "done"
            : "error";
      if (matchedLiveStep) {
        const computedDuration =
          explicitDurationMs ??
          (matchedLiveStep.startedAtMs > 0 ? Math.max(1, Date.now() - matchedLiveStep.startedAtMs) : undefined);
        liveSteps[stepIdx] = {
          ...matchedLiveStep,
          kind: "tool",
          ...(evDomain ? { domain: evDomain } : {}),
          ...(evAction ? { action: evAction } : {}),
          category: humanMeta.category,
          labelInProgressRu: humanMeta.inProgressRu,
          labelDoneRu: humanMeta.doneRu,
          ...(stepOutcome ? { outcome: stepOutcome } : {}),
          status: resolvedLiveStepStatus,
          ...(computedDuration !== undefined ? { durationMs: computedDuration } : {}),
          ...(resultSummaryRu ? { resultSummaryRu } : {}),
          ...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
        };
        emitLiveSteps();
      } else if (toolName) {
        liveSteps.push({
          id: callId || `${toolName}-${Date.now()}`,
          kind: "tool",
          toolName,
          ...(evDomain ? { domain: evDomain } : {}),
          ...(evAction ? { action: evAction } : {}),
          category: humanMeta.category,
          labelInProgressRu: humanMeta.inProgressRu,
          labelDoneRu: humanMeta.doneRu,
          ...(stepOutcome ? { outcome: stepOutcome } : {}),
          status: resolvedLiveStepStatus,
          startedAtMs: Date.now(),
          ...(explicitDurationMs !== undefined ? { durationMs: explicitDurationMs } : {}),
          ...(resultSummaryRu ? { resultSummaryRu } : {}),
          ...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
        });
        emitLiveSteps();
      }

      // Server emits pair: tool_call_finished -> tool_end; deduplicate side effects & store logs.
      const dedupeSignature = `${callId || toolName}:${JSON.stringify(res ?? null).slice(0, 120)}`;
      const fallbackToolSig = `${toolName}:${JSON.stringify(res ?? null).slice(0, 120)}`;
      const alreadyFinalized =
        completedToolKeys.has(dedupeSignature) ||
        (event === "tool_end" && completedToolKeys.has(fallbackToolSig));
      completedToolKeys.add(dedupeSignature);
      completedToolKeys.add(fallbackToolSig);

      const resolvedToolMsgStatus: ToolUiMessage["status"] = isAwaitingConfirm
        ? "confirmation_required"
        : isOk
          ? "done"
          : "failed";
      setMessages((prev) => {
        let matched = false;
        const updated = prev.map((m) => {
          if (m.kind === "tool" && m.status === "running" && ((callId && m.callId === callId) || (!callId && toolName && m.name === toolName))) {
            matched = true;
            return {
              ...m,
              status: resolvedToolMsgStatus,
              result: res,
              ok: isOk,
              ...(explicitDurationMs !== undefined ? { durationMs: explicitDurationMs } : {}),
              ...(resultSummaryRu ? { summaryRu: resultSummaryRu } : {}),
              ...(evDomain ? { domain: evDomain } : {}),
              ...(evAction ? { action: evAction } : {}),
            };
          }
          return m;
        });
        if (!matched && toolName) {
          return prev.map((m) => {
            if (!matched && m.kind === "tool" && m.status === "running" && m.name === toolName) {
              matched = true;
              return {
                ...m,
                status: resolvedToolMsgStatus,
                result: res,
                ok: isOk,
                ...(explicitDurationMs !== undefined ? { durationMs: explicitDurationMs } : {}),
                ...(resultSummaryRu ? { summaryRu: resultSummaryRu } : {}),
                ...(evDomain ? { domain: evDomain } : {}),
                ...(evAction ? { action: evAction } : {}),
              };
            }
            return m;
          });
        }
        return updated;
      });

      if (alreadyFinalized) {
        return;
      }

      const category = humanMeta.category === "desktop"
        ? "workstation"
        : humanMeta.category === "finance"
          ? "financial"
          : "clinical";
      useCopilotStore.getState().addToolLog({
        toolName: toolName || "tool",
        category,
        status: isAwaitingConfirm ? "pending" : isOk ? "success" : "rejected",
        args: toolArgs,
        ...(explicitDurationMs !== undefined ? { durationMs: explicitDurationMs } : {}),
        resultSummary:
          resultSummaryRu ||
          (isAwaitingConfirm ? "Ожидает подтверждения" : isOk ? humanMeta.doneRu : "Ошибка выполнения"),
      });

      // Active diff synchronization for workstation & clinical state mutations
      if (isOk) {
        if (toolName.includes("replace_file") || toolName.includes("edit_file")) {
          useCopilotStore.getState().setActiveDiff({
            id: `diff-${Date.now()}`,
            title: "Правка файла на ПК",
            targetEntity: String(toolArgs.targetFile || toolArgs.path || toolArgs.filePath || "Файл на ПК"),
            beforeText: String(toolArgs.targetContent || toolArgs.target || ""),
            afterText: String(toolArgs.replacementContent || toolArgs.replacement || ""),
            applied: true,
          });
        } else if (toolName.includes("write_clinical_file") || toolName.includes("write_file")) {
          useCopilotStore.getState().setActiveDiff({
            id: `diff-${Date.now()}`,
            title: "Запись файла на ПК",
            targetEntity: String(toolArgs.targetFile || toolArgs.path || toolArgs.filePath || "Файл на ПК"),
            beforeText: "Файл отсутствует или перезаписывается",
            afterText: typeof toolArgs.content === "string" ? toolArgs.content : JSON.stringify(toolArgs.content, null, 2),
            applied: true,
          });
        }
      }

      if (isOk && toolName) {
        cacheNames(toolName, res, toolArgs);
        executeCopilotToolSideEffects({
          toolName,
          args: toolArgs,
          result: res,
          ok: isOk,
        });
      }
    } else if (
      event === "confirmation_required" ||
      event === "tool_confirmation_required" ||
      event === "action_proposal"
    ) {
      const cToolName = String(data.toolName || data.name || data.tool || "action");
      const cArgs: Record<string, unknown> = isPlainRecord(data.args)
        ? data.args
        : isPlainRecord(data.arguments)
          ? data.arguments
          : {};
      const cCallId = String(data.callId || data.call_id || Date.now());
      const cMeta = resolveToolHumanLabel(cToolName, {
        domain: readOptionalStringProp(data, "domain") ?? readOptionalStringProp(cArgs, "domain"),
        action: readOptionalStringProp(data, "action") ?? readOptionalStringProp(cArgs, "action"),
        args: cArgs,
        summaryRu: readOptionalStringProp(data, "summaryRu"),
      });
      const existingConfirmIdx = liveSteps.findIndex((s) => s.id === cCallId);
      const existingConfirmStep = existingConfirmIdx >= 0 ? liveSteps[existingConfirmIdx] : undefined;
      const confirmStep: CopilotLiveStep = {
        id: cCallId,
        toolName: cToolName,
        category: cMeta.category,
        labelInProgressRu: cMeta.inProgressRu,
        labelDoneRu: cMeta.doneRu,
        status: "awaiting_confirm",
        startedAtMs: existingConfirmStep ? existingConfirmStep.startedAtMs : Date.now(),
        ...(cMeta.technicalCode ? { technicalCode: cMeta.technicalCode } : {}),
      };
      if (existingConfirmIdx >= 0) {
        liveSteps[existingConfirmIdx] = confirmStep;
      } else {
        liveSteps.push(confirmStep);
      }
      emitLiveSteps();

      const cMsg: ConfirmUiMessage = {
        kind: "confirmation",
        callId: cCallId,
        name: cToolName,
        args: cArgs,
      };
      setMessages((prev) => [...prev, cMsg]);
      setPending({ callId: cMsg.callId, name: cMsg.name, args: cMsg.args });

      // Generate active diff card ahead of confirmation
      if (cToolName.includes("replace_file") || cToolName.includes("edit_file")) {
        useCopilotStore.getState().setActiveDiff({
          id: `diff-${Date.now()}`,
          title: "Правка файла на ПК",
          targetEntity: String(cArgs.path || cArgs.filePath || "Файл на ПК"),
          beforeText: String(cArgs.target || ""),
          afterText: String(cArgs.replacement || ""),
          applied: false,
        });
      } else if (cToolName.includes("write_clinical_file") || cToolName.includes("write_file")) {
        useCopilotStore.getState().setActiveDiff({
          id: `diff-${Date.now()}`,
          title: "Запись файла на ПК",
          targetEntity: String(cArgs.path || cArgs.filePath || "Файл на ПК"),
          beforeText: "Файл отсутствует или перезаписывается",
          afterText: typeof cArgs.content === "string" ? cArgs.content : JSON.stringify(cArgs.content, null, 2),
          applied: false,
        });
      }
    } else if (event === "react_steps" || event === "react_pipeline") {
      const steps: ReactStepItem[] = Array.isArray(data.steps)
        ? data.steps.filter(isReactStepItem)
        : [];
      const title = typeof data.title === "string" ? data.title : undefined;
      const isComplete = typeof data.isComplete === "boolean" ? data.isComplete : false;
      const currentStepIndex =
        typeof data.currentStepIndex === "number" ? data.currentStepIndex : undefined;
      const totalDurationMs =
        typeof data.totalDurationMs === "number" ? data.totalDurationMs : undefined;

      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.kind === "react_steps") {
          return [
            ...prev.slice(0, -1),
            {
              ...last,
              steps,
              title: title || last.title,
              isComplete,
              currentStepIndex,
              totalDurationMs,
            },
          ];
        }
        return [
          ...prev,
          {
            kind: "react_steps",
            title,
            steps,
            isComplete,
            currentStepIndex,
            totalDurationMs,
          },
        ];
      });
    } else if (event === "proactive_alert") {
      const raw: Record<string, unknown> = isPlainRecord(data.data) ? data.data : data;
      if (typeof raw.id === "string") {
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
        setProactiveAlerts((prev) => {
          if (prev.some((a) => a.id === alertData.id)) return prev;
          return [alertData, ...prev];
        });
        const hitl = parseWhatsAppApprovalCard(alertData.data?.approvalCard);
        if (hitl?.approvalId) {
          setWhatsappHitLCards((prev) => {
            if (prev.some((c) => c.approvalId === hitl.approvalId)) return prev;
            return [hitl, ...prev];
          });
        }
      }
    } else if (event === "proactive_alert_resolved") {
      const cardId = String(data.id || "");
      setWhatsappHitLCards((prev) =>
        prev.map((c) =>
          c.approvalId === cardId
            ? {
                ...c,
                status: data.status === "approved" ? "approved" : "rejected",
              }
            : c,
        ),
      );
      setProactiveAlerts((prev) =>
        prev.filter(
          (a) =>
            a.id !== `alert_hitl_${cardId}` && a.data?.approvalId !== cardId,
        ),
      );
    } else if (event === "proactive_alert_dismissed") {
      const alertId = String(data.alertId || "");
      setProactiveAlerts((prev) => prev.filter((a) => a.id !== alertId));
    } else if (event === "done" || event === "finish") {
      if (
        typeof data.undoBatchId === "string" &&
        data.undoBatchId.trim() === data.undoBatchId &&
        isValidUuid(data.undoBatchId)
      ) {
        useCopilotStore.getState().registerUndoBatch({
          undoBatchId: data.undoBatchId,
          summaryRu:
            typeof data.actionSummaryRu === "string" && data.actionSummaryRu.trim()
              ? data.actionSummaryRu.trim()
              : "Изменения ассистента в приёме",
        });
      }
      const finalizedSteps = liveSteps.map((s) =>
        s.status === "running"
          ? {
              ...s,
              status: "done" as const,
              durationMs: s.startedAtMs > 0 ? Math.max(1, Date.now() - s.startedAtMs) : s.durationMs,
            }
          : s,
      );
      if (finalizedSteps.length > 0) {
        onLiveStepsChange?.(finalizedSteps);
      }
      const resolvedDoneSummary = parseAgentTurnSummary(data.turnSummary) ?? latestTurnSummary;
      setPhase(null);
      setMessages((prev) => {
        const next = prev.map((m) =>
          (m.kind === "text" || m.kind === "thinking") && m.streaming ? { ...m, streaming: false } : m,
        );
        if (finalizedSteps.length === 0 && !resolvedDoneSummary) return next;
        for (let idx = next.length - 1; idx >= 0; idx -= 1) {
          const item = next[idx];
          if (item && item.kind === "text" && item.role === "assistant") {
            next[idx] = {
              ...item,
              ...(finalizedSteps.length > 0 ? { executedSteps: finalizedSteps } : {}),
              ...(resolvedDoneSummary ? { turnSummary: resolvedDoneSummary } : {}),
            };
            break;
          }
        }
        return next;
      });
    } else if (event === "budget_exceeded") {
      setPhase(null);
      setMessages((prev) => [
        ...prev.map((m) => ((m.kind === "text" || m.kind === "thinking") && m.streaming ? { ...m, streaming: false } : m)),
        {
          kind: "text",
          role: "assistant",
          text: "Превышен месячный лимит токенов Copilot для клиники.",
          streaming: false,
        },
      ]);
    } else if (event === "error") {
      setPhase(null);
      setMessages((prev) => [
        ...prev.map((m) => ((m.kind === "text" || m.kind === "thinking") && m.streaming ? { ...m, streaming: false } : m)),
        {
          kind: "text",
          role: "assistant",
          text: `Ошибка: ${String(data.detail || data.message || "Помощник не ответил — повторите запрос.")}`,
          streaming: false,
        },
      ]);
    }
  };
}
