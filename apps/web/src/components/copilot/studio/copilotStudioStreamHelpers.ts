/**
 * copilotStudioStreamHelpers.ts — SSE event processing and clinical workspace
 * event dispatching for CopilotStudioModal (Mandates 8b, 8be, 8zq).
 */

import { isValidUuid } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { useCopilotStore, type CopilotUndoBatchRecord, type ToolExecutionLog } from "../../../store/copilotStore";
import {
  type ConfigDiffProposal,
  type CopilotActionProposalItem,
  type CopilotChatMessage,
  type StudioContextSnapshot,
  extractSuggestions,
} from "./copilotStudioHelpers";
import { extractTelemetryPatchFromSseEvent } from "../telemetry/telemetryTypes";
import type { ConfigDiffPatchInput } from "../ConfigDiffPreviewCard";
import type { ConfiguratorDiffEntryDto } from "../client/c1c4ConfiguratorApi";
import type { SecretInputPromptPayload } from "../SecretInputSheet";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import {
  type AgentTurnSummary,
  type CopilotLiveStep,
  extractStepResultSummaryRu,
  parseAgentStepOutcome,
  parseAgentTurnSummary,
  resolveToolHumanLabel,
  sanitizeHumanStepText,
} from "../copilotToolHumanLabels";

export interface CopilotStreamToolCallRecord {
  readonly toolName: string;
  readonly args?: Record<string, unknown> | undefined;
  readonly result: unknown;
}

export interface SseProcessState {
  accumulatedText: string;
  accumulatedThought: string;
  pendingAction?: CopilotChatMessage["actionProposal"] | undefined;
  pendingActions?: CopilotActionProposalItem[] | undefined;
  pendingConfigDiff?: ConfigDiffProposal | undefined;
  pendingSecretPrompt?: SecretInputPromptPayload | undefined;
  pendingToolResult?: unknown | undefined;
  pendingToolName?: string | undefined;
  toolCalls?: CopilotStreamToolCallRecord[] | undefined;
  liveSteps?: CopilotLiveStep[] | undefined;
  turnSummary?: AgentTurnSummary | undefined;
  resolvedServerSessionId: string;
  activeRunId?: string | undefined;
  undoBatchId?: string | undefined;
  executedToolSignatures?: Set<string> | undefined;
  argsByCallId?: Map<string, Record<string, unknown>> | undefined;
  startedCallIds?: Set<string> | undefined;
  finishedCallIds?: Set<string> | undefined;
}

export function formatToolCallsBriefSummary(
  toolCalls: readonly CopilotStreamToolCallRecord[],
): string {
  if (toolCalls.length === 0) return "";
  const lines = toolCalls.map((tc) => {
    const rec = isPlainRecord(tc.result) ? tc.result : undefined;
    const isOk = !(rec?.success === false || rec?.ok === false);
    const label = resolveToolHumanLabel(tc.toolName, { args: tc.args }).doneRu;
    const summary = extractStepResultSummaryRu({}, tc.result, isOk);
    const statusLabel =
      rec?.status === "confirmation_required"
        ? "ожидает подтверждения"
        : !isOk
          ? "не выполнено"
          : "выполнено";
    return summary ? `- ${label} (${statusLabel}): ${summary}` : `- ${label} (${statusLabel})`;
  });
  return `Результаты действий:\n${lines.join("\n")}`;
}

export function finalizeLiveSteps(steps?: readonly CopilotLiveStep[]): CopilotLiveStep[] {
  if (!steps || steps.length === 0) return [];
  const now = Date.now();
  return steps.map((step) => {
    if (step.status !== "running") return step;
    const elapsed = step.startedAtMs > 0 ? Math.max(1, now - step.startedAtMs) : step.durationMs;
    return {
      ...step,
      status: "done" as const,
      ...(typeof elapsed === "number" ? { durationMs: elapsed } : {}),
    };
  });
}

function syncCacheTelemetryFromEvent(evType: string, data: Record<string, unknown>): void {
  const patch = extractTelemetryPatchFromSseEvent(evType, data);
  if (patch) {
    useCopilotStore.getState().updateTelemetry(patch);
  }
}

function extractConfigPatchesFromRecord(raw: unknown): ConfigDiffPatchInput[] {
  if (!Array.isArray(raw)) return [];
  const out: ConfigDiffPatchInput[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item) || typeof item.key !== "string") continue;
    const st = item.scopeType;
    const scopeType =
      st === "org" || st === "branch" || st === "workstation" || st === "user" ? st : undefined;
    out.push({
      key: item.key,
      value: item.value,
      ...(scopeType ? { scopeType } : {}),
      ...(typeof item.scopeId === "string" || item.scopeId === null ? { scopeId: item.scopeId } : {}),
    });
  }
  return out;
}

function extractConfigDiffsFromRecord(raw: unknown): ConfiguratorDiffEntryDto[] {
  if (!Array.isArray(raw)) return [];
  const out: ConfiguratorDiffEntryDto[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item) || typeof item.key !== "string" || typeof item.titleRu !== "string") {
      continue;
    }
    const st = item.scopeType;
    const scopeType: ConfiguratorDiffEntryDto["scopeType"] =
      st === "branch" || st === "workstation" || st === "user" ? st : "org";
    out.push({
      key: item.key,
      titleRu: item.titleRu,
      scopeType,
      scopeId: typeof item.scopeId === "string" ? item.scopeId : null,
      oldValue: item.oldValue,
      newValue: item.newValue,
      changed: Boolean(item.changed),
      isSecret: Boolean(item.isSecret),
      saveMode: typeof item.saveMode === "string" ? item.saveMode : "instant",
    });
  }
  return out;
}

function extractSecretPromptFromResult(raw: unknown): SecretInputPromptPayload | undefined {
  if (!isPlainRecord(raw)) return undefined;
  if (raw.uiAction !== "open_secret_vault_prompt" || typeof raw.secretKey !== "string") {
    return undefined;
  }
  const hosts = Array.isArray(raw.allowedEgressHosts)
    ? raw.allowedEgressHosts.filter((h): h is string => typeof h === "string")
    : undefined;
  return {
    secretKey: raw.secretKey,
    providerGroup: typeof raw.providerGroup === "string" ? raw.providerGroup : "network",
    labelRu: typeof raw.labelRu === "string" ? raw.labelRu : "Защищённый ввод ключа",
    ...(typeof raw.messageRu === "string" ? { messageRu: raw.messageRu } : {}),
    ...(hosts ? { allowedEgressHosts: hosts } : {}),
  };
}

function isApplySettingsBatchToolCall(
  toolName: string,
  evArgs: Record<string, unknown>,
  evDomain?: string,
  evAction?: string,
): boolean {
  const normalized = toolName.trim().toLowerCase();
  if (normalized === "apply_clinic_settings_batch") return true;
  if (normalized === "crm_call") {
    const domain = (evDomain ?? readOptionalStringProp(evArgs, "domain") ?? "").toLowerCase();
    const action = (evAction ?? readOptionalStringProp(evArgs, "action") ?? "").toLowerCase();
    return domain === "settings_ops" && action === "apply_batch";
  }
  return false;
}

function resolveConfigArgsPayload(evArgs: Record<string, unknown>): Record<string, unknown> {
  if (isPlainRecord(evArgs.args)) {
    return evArgs.args;
  }
  return evArgs;
}

function isClinicalProtocolProposalTool(
  toolName: string,
  payload?: Record<string, unknown>,
): boolean {
  const normalized = toolName.trim().toLowerCase();
  if (
    normalized === "generate_clinical_protocol_entry" ||
    normalized === "generate_clinical_protocol" ||
    normalized === "update_tooth_status" ||
    normalized === "record_treatment"
  ) {
    return true;
  }
  if (normalized === "crm_call" && payload) {
    const domain = (readOptionalStringProp(payload, "domain") ?? "").toLowerCase();
    return domain === "emk" || domain === "odontogram";
  }
  return false;
}

function isStrictUuid(val: string): boolean {
  return val.trim() === val && isValidUuid(val);
}

export function processCopilotSseEvent(params: {
  event: string;
  data: Record<string, unknown>;
  state: SseProcessState;
  assistantMsgId: string;
  localPendingAction?: CopilotChatMessage["actionProposal"] | undefined;
  setActiveToolName: (name: string | null) => void;
  setCurrentThought: (thought: string) => void;
  setLiveSteps?: ((steps: CopilotLiveStep[]) => void) | undefined;
  setActiveDiff: (diff: {
    id: string;
    title: string;
    targetEntity: string;
    beforeText: string;
    afterText: string;
    applied: boolean;
  }) => void;
  addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => void;
  onRunStarted?: ((runId: string) => void) | undefined;
  onSessionResolved?: ((sessionId: string) => void) | undefined;
  onUndoBatchDetected?: ((batch: Omit<CopilotUndoBatchRecord, "createdAt">) => void) | undefined;
  onSecretPromptDetected?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  onPlanUpdated?: ((plan: unknown) => void) | undefined;
  setAndTrackMessages: (
    updater: CopilotChatMessage[] | ((prev: CopilotChatMessage[]) => CopilotChatMessage[]),
  ) => void;
  defaultToolName: string;
}): void {
  const {
    event, data, state, assistantMsgId, localPendingAction,
    setActiveToolName, setCurrentThought, setLiveSteps, setActiveDiff,
    addToolLog, onRunStarted, onSessionResolved, onUndoBatchDetected, onSecretPromptDetected, onPlanUpdated, setAndTrackMessages, defaultToolName,
  } = params;
  const evType = typeof data.type === "string" ? data.type : event;
  syncCacheTelemetryFromEvent(evType, data);
  if (typeof data.sessionId === "string" && isStrictUuid(data.sessionId)) {
    state.resolvedServerSessionId = data.sessionId;
    onSessionResolved?.(data.sessionId);
  }
  if (typeof data.runId === "string" && isStrictUuid(data.runId) && state.activeRunId !== data.runId) {
    state.activeRunId = data.runId;
    onRunStarted?.(data.runId);
  }
  const evUndoBatch =
    typeof data.undoBatchId === "string" && isStrictUuid(data.undoBatchId)
      ? data.undoBatchId
      : isPlainRecord(data.result) &&
          typeof data.result.undoBatchId === "string" &&
          isStrictUuid(data.result.undoBatchId)
        ? data.result.undoBatchId
        : undefined;
  if (evUndoBatch && state.undoBatchId !== evUndoBatch) {
    state.undoBatchId = evUndoBatch;
    onUndoBatchDetected?.({
      undoBatchId: evUndoBatch,
      summaryRu:
        readOptionalStringProp(data, "actionSummaryRu") ??
        "Изменения ассистента в приёме",
    });
  }
  const evArgsRaw = data.args ?? data.arguments;
  const evArgs: Record<string, unknown> = isPlainRecord(evArgsRaw) ? evArgsRaw : {};

  if (evType === "token" && typeof data.text === "string") {
    state.accumulatedText += data.text;
  } else if (evType === "step_note" && typeof data.text === "string") {
    const noteText = sanitizeHumanStepText(data.text);
    if (noteText) {
      if (data.replacesStreamedInterim === true && state.accumulatedText.trim().length > 0) {
        const trimmedAcc = state.accumulatedText.trim();
        if (trimmedAcc === noteText || trimmedAcc.endsWith(noteText)) {
          state.accumulatedText = trimmedAcc.slice(0, trimmedAcc.length - noteText.length).trim();
        }
      }
      if (!state.liveSteps) {
        state.liveSteps = [];
      }
      const iterationNum = typeof data.iteration === "number" ? data.iteration : 1;
      const noteId = `step-note-${iterationNum}-${state.liveSteps.length}`;
      const alreadyHasNote = state.liveSteps.some(
        (s) => s.kind === "note" && s.labelDoneRu === noteText && s.iteration === iterationNum,
      );
      if (!alreadyHasNote) {
        state.liveSteps.push({
          id: noteId,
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
        setLiveSteps?.([...state.liveSteps]);
      }
    }
  } else if (evType === "turn_summary") {
    const parsedSummary = parseAgentTurnSummary(data.summary ?? data);
    if (parsedSummary) {
      state.turnSummary = parsedSummary;
    }
  } else if (
    (evType === "thought" || evType === "thinking" || evType === "reasoning") &&
    typeof data.text === "string"
  ) {
    state.accumulatedThought += data.text;
    setCurrentThought(state.accumulatedThought);
  } else if (evType === "compact_triggered") {
    const compactNotice = "Контекст сжат, освобождено место для новых шагов";
    setCurrentThought(compactNotice);
    showToast(compactNotice, "info");
  } else if (evType === "status") {
    const statusText = sanitizeHumanStepText(
      readOptionalStringProp(data, "summaryRu") ??
        readOptionalStringProp(data, "message") ??
        readOptionalStringProp(data, "text"),
    );
    if (statusText) {
      setCurrentThought(statusText);
    }
  } else if (
    evType === "confirmation_required" ||
    evType === "action_proposal" ||
    evType === "tool_call" ||
    evType === "tool_call_started" ||
    evType === "tool_start"
  ) {
    const toolName = String(data.toolName || data.tool || data.name || defaultToolName);
    const evDomain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(evArgs, "domain");
    const evAction = readOptionalStringProp(data, "action") ?? readOptionalStringProp(evArgs, "action");
    const evSummaryRu =
      readOptionalStringProp(data, "summaryRu") ?? readOptionalStringProp(data, "descriptionRu");
    const humanMeta = resolveToolHumanLabel(toolName, {
      domain: evDomain,
      action: evAction,
      args: evArgs,
      summaryRu: evSummaryRu,
    });
    const rawCallId = data.callId ?? data.call_id;
    const callIdKey = rawCallId ? String(rawCallId) : "";
    const stepId = callIdKey || `${toolName}-${Date.now()}`;
    const isConfirmEvent = evType === "confirmation_required" || evType === "action_proposal";
    if (!state.argsByCallId) {
      state.argsByCallId = new Map<string, Record<string, unknown>>();
    }
    if (callIdKey && Object.keys(evArgs).length > 0) {
      state.argsByCallId.set(callIdKey, evArgs);
    }
    if (!state.startedCallIds) {
      state.startedCallIds = new Set<string>();
    }
    const alreadyStartedForCall = Boolean(callIdKey && !isConfirmEvent && state.startedCallIds.has(callIdKey));
    if (callIdKey && !isConfirmEvent) {
      state.startedCallIds.add(callIdKey);
    }

    setActiveToolName(toolName);
    if (!state.liveSteps) {
      state.liveSteps = [];
    }
    const existingIdx = state.liveSteps.findIndex(
      (s) =>
        (rawCallId && s.id === String(rawCallId)) ||
        (!rawCallId && s.status === "running" && s.toolName === toolName),
    );
    const evNarrationRaw = readOptionalStringProp(data, "narrationRu");
    const evNarrationRu = evNarrationRaw ? sanitizeHumanStepText(evNarrationRaw) : undefined;
    const existingStep = existingIdx >= 0 ? state.liveSteps[existingIdx] : undefined;
    const nextStep: CopilotLiveStep = {
      id: existingStep ? existingStep.id : stepId,
      kind: "tool",
      toolName,
      ...(evDomain ? { domain: evDomain } : {}),
      ...(evAction ? { action: evAction } : {}),
      category: humanMeta.category,
      labelInProgressRu: humanMeta.inProgressRu,
      labelDoneRu: humanMeta.doneRu,
      ...(evNarrationRu || existingStep?.narrationRu
        ? { narrationRu: evNarrationRu || existingStep?.narrationRu }
        : {}),
      status: isConfirmEvent ? "awaiting_confirm" : "running",
      startedAtMs: existingStep ? existingStep.startedAtMs : Date.now(),
      ...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
    };
    if (existingIdx >= 0) {
      state.liveSteps[existingIdx] = nextStep;
    } else {
      state.liveSteps.push(nextStep);
    }
    setLiveSteps?.([...state.liveSteps]);

    const desc = sanitizeHumanStepText(evSummaryRu) || humanMeta.doneRu;
    if (isConfirmEvent) {
      if (isApplySettingsBatchToolCall(toolName, evArgs, evDomain, evAction)) {
        const cfgArgs = resolveConfigArgsPayload(evArgs);
        const patches = extractConfigPatchesFromRecord(cfgArgs.patches ?? evArgs.patches);
        state.pendingConfigDiff = {
          id: String(data.callId || `cfg-diff-${Date.now()}`),
          patches,
          reason:
            readOptionalStringProp(cfgArgs, "reason") ??
            readOptionalStringProp(evArgs, "reason") ??
            desc,
          confirmToken:
            readOptionalStringProp(cfgArgs, "confirmToken") ??
            readOptionalStringProp(evArgs, "confirmToken"),
        };
      } else {
        const proposal: CopilotActionProposalItem = {
          id: String(data.callId || data.call_id || `act-${Date.now()}`),
          toolName,
          description: desc,
          payload: evArgs,
        };
        state.pendingAction = proposal;
        if (!state.pendingActions) {
          state.pendingActions = [];
        }
        const existingProposalIdx = state.pendingActions.findIndex((p) => p.id === proposal.id);
        if (existingProposalIdx >= 0) {
          state.pendingActions[existingProposalIdx] = proposal;
        } else {
          state.pendingActions.push(proposal);
        }
      }
    }
    if (!alreadyStartedForCall) {
      addToolLog({
        toolName,
        category: humanMeta.category === "desktop" ? "workstation" : humanMeta.category === "finance" ? "financial" : "clinical",
        status: "pending",
        args: evArgs,
        resultSummary: desc,
      });
    }
  } else if (
    evType === "tool_end" ||
    evType === "tool_call_finished" ||
    evType === "tool_result"
  ) {
    setActiveToolName(null);
    const rawCallId = data.callId ?? data.call_id;
    const callIdKey = rawCallId ? String(rawCallId) : "";
    const cachedStartArgs = callIdKey ? state.argsByCallId?.get(callIdKey) : undefined;
    const resolvedEvArgs: Record<string, unknown> =
      Object.keys(evArgs).length > 0 ? evArgs : (cachedStartArgs ?? {});
    state.pendingToolName = String(
      data.toolName || data.name || data.tool || state.pendingAction?.toolName || "",
    );
    const rawToolResult = data.result ?? data.data ?? data.payload;
    const evDomain = readOptionalStringProp(data, "domain") ?? readOptionalStringProp(resolvedEvArgs, "domain");
    const evAction = readOptionalStringProp(data, "action") ?? readOptionalStringProp(resolvedEvArgs, "action");
    const resRec = isPlainRecord(rawToolResult) ? rawToolResult : undefined;
    const isAwaitingConfirm =
      resRec?.status === "confirmation_required" ||
      resRec?.confirmationRequired === true ||
      resRec?.requiresConfirmation === true ||
      data.status === "confirmation_required" ||
      data.status === "awaiting_confirm";
    if (!isAwaitingConfirm) {
      state.pendingToolResult = rawToolResult;
    }
    const isOk =
      !isAwaitingConfirm &&
      data.ok !== false &&
      data.status !== "failed" &&
      !(resRec && (resRec.success === false || resRec.ok === false));
    const humanMeta = resolveToolHumanLabel(state.pendingToolName, {
      domain: evDomain,
      action: evAction,
      args: resolvedEvArgs,
      summaryRu: readOptionalStringProp(data, "summaryRu"),
    });
    const stepOutcome = parseAgentStepOutcome(data.stepOutcome);
    const resultSummaryRu = stepOutcome?.whatDoneRu ?? extractStepResultSummaryRu(data, rawToolResult, isOk);
    const explicitDurationMs =
      typeof data.durationMs === "number" && Number.isFinite(data.durationMs) && data.durationMs >= 0
        ? Math.round(data.durationMs)
        : undefined;

    if (!state.finishedCallIds) {
      state.finishedCallIds = new Set<string>();
    }
    const alreadyFinishedForCall = Boolean(callIdKey && state.finishedCallIds.has(callIdKey));
    if (callIdKey) {
      state.finishedCallIds.add(callIdKey);
    }

    if (!state.liveSteps) {
      state.liveSteps = [];
    }
    if (state.pendingToolName) {
      let matchIdx = rawCallId
        ? state.liveSteps.findIndex((s) => s.id === String(rawCallId))
        : -1;
      if (matchIdx < 0) {
        for (let idx = state.liveSteps.length - 1; idx >= 0; idx -= 1) {
          const candidate = state.liveSteps[idx];
          if (candidate && candidate.toolName === state.pendingToolName && candidate.status !== "done" && candidate.status !== "error") {
            matchIdx = idx;
            break;
          }
        }
      }
      const matchedStep = matchIdx >= 0 ? state.liveSteps[matchIdx] : undefined;
      const resolvedStepStatus: CopilotLiveStep["status"] =
        isAwaitingConfirm || (matchedStep?.status === "awaiting_confirm" && resRec?.status === "confirmation_required")
          ? "awaiting_confirm"
          : isOk
            ? "done"
            : "error";
      if (matchedStep) {
        const computedDuration =
          explicitDurationMs ??
          (matchedStep.startedAtMs > 0 ? Math.max(1, Date.now() - matchedStep.startedAtMs) : undefined);
        state.liveSteps[matchIdx] = {
          ...matchedStep,
          kind: "tool",
          ...(evDomain ? { domain: evDomain } : {}),
          ...(evAction ? { action: evAction } : {}),
          category: humanMeta.category,
          labelInProgressRu: humanMeta.inProgressRu,
          labelDoneRu: humanMeta.doneRu,
          ...(stepOutcome ? { outcome: stepOutcome } : {}),
          status: resolvedStepStatus,
          ...(computedDuration !== undefined ? { durationMs: computedDuration } : {}),
          ...(resultSummaryRu ? { resultSummaryRu } : {}),
          ...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
        };
      } else {
        state.liveSteps.push({
          id: rawCallId ? String(rawCallId) : `${state.pendingToolName}-${Date.now()}`,
          kind: "tool",
          toolName: state.pendingToolName,
          ...(evDomain ? { domain: evDomain } : {}),
          ...(evAction ? { action: evAction } : {}),
          category: humanMeta.category,
          labelInProgressRu: humanMeta.inProgressRu,
          labelDoneRu: humanMeta.doneRu,
          ...(stepOutcome ? { outcome: stepOutcome } : {}),
          status: resolvedStepStatus,
          startedAtMs: Date.now(),
          ...(explicitDurationMs !== undefined ? { durationMs: explicitDurationMs } : {}),
          ...(resultSummaryRu ? { resultSummaryRu } : {}),
          ...(humanMeta.technicalCode ? { technicalCode: humanMeta.technicalCode } : {}),
        });
      }
      setLiveSteps?.([...state.liveSteps]);
    }

    if (!state.toolCalls) {
      state.toolCalls = [];
    }
    if (state.pendingToolName && !alreadyFinishedForCall) {
      state.toolCalls.push({
        toolName: state.pendingToolName,
        ...(Object.keys(resolvedEvArgs).length > 0 ? { args: resolvedEvArgs } : {}),
        result: rawToolResult,
      });
    }
    const secretPrompt = extractSecretPromptFromResult(state.pendingToolResult);
    if (secretPrompt) {
      state.pendingSecretPrompt = secretPrompt;
      onSecretPromptDetected?.(secretPrompt);
    }
    if (
      isApplySettingsBatchToolCall(state.pendingToolName, resolvedEvArgs, evDomain, evAction) &&
      isPlainRecord(state.pendingToolResult)
    ) {
      const cfgArgs = resolveConfigArgsPayload(resolvedEvArgs);
      const resultArgs = isPlainRecord(state.pendingToolResult.args)
        ? resolveConfigArgsPayload(state.pendingToolResult.args)
        : undefined;
      const previewRec = isPlainRecord(state.pendingToolResult.preview)
        ? state.pendingToolResult.preview
        : undefined;
      const patches = extractConfigPatchesFromRecord(
        state.pendingToolResult.patches ??
          previewRec?.patches ??
          resultArgs?.patches ??
          cfgArgs.patches ??
          resolvedEvArgs.patches,
      );
      const initialDiffs = extractConfigDiffsFromRecord(
        state.pendingToolResult.diffs ?? previewRec?.diffs,
      );
      if (patches.length > 0 || initialDiffs.length > 0) {
        state.pendingConfigDiff = {
          id: String(data.callId || `cfg-diff-${Date.now()}`),
          patches,
          initialDiffs,
          reason:
            readOptionalStringProp(state.pendingToolResult, "reason") ??
            (resultArgs ? readOptionalStringProp(resultArgs, "reason") : undefined) ??
            readOptionalStringProp(cfgArgs, "reason") ??
            readOptionalStringProp(resolvedEvArgs, "reason") ??
            "Предпросмотр изменений настроек клиники",
        };
        state.pendingAction = undefined;
      }
    }
    if (
      !alreadyFinishedForCall &&
      (resolvedEvArgs.beforeText ||
        resolvedEvArgs.afterText ||
        state.pendingToolName.includes("file") ||
        state.pendingToolName.includes("workstation"))
    ) {
      const targetFile = String(
        resolvedEvArgs.targetFile ||
          resolvedEvArgs.targetEntity ||
          resolvedEvArgs.path ||
          resolvedEvArgs.filePath ||
          resolvedEvArgs.file ||
          "workstation_document.txt",
      );
      const resultText =
        typeof state.pendingToolResult === "string"
          ? state.pendingToolResult
          : JSON.stringify(state.pendingToolResult, null, 2);
      setActiveDiff({
        id: `diff-${Date.now()}`,
        title: `Изменения файла: ${targetFile.split(/[/\\]/).pop() || targetFile}`,
        targetEntity: targetFile,
        beforeText: String(
          resolvedEvArgs.beforeText ||
            resolvedEvArgs.targetContent ||
            resolvedEvArgs.target ||
            "(Исходное состояние файла)",
        ),
        afterText: String(
          resolvedEvArgs.afterText ||
            resolvedEvArgs.replacementContent ||
            resolvedEvArgs.replacement ||
            resolvedEvArgs.content ||
            resultText ||
            "",
        ),
        applied: false,
      });
    }
    if (!alreadyFinishedForCall) {
      addToolLog({
        toolName: state.pendingToolName,
        category: humanMeta.category === "desktop" ? "workstation" : humanMeta.category === "finance" ? "financial" : "clinical",
        status: isAwaitingConfirm ? "pending" : isOk ? "success" : "rejected",
        args: resolvedEvArgs,
        ...(explicitDurationMs !== undefined ? { durationMs: explicitDurationMs } : {}),
        resultSummary: resultSummaryRu || humanMeta.doneRu,
      });
    }
    const sig = callIdKey
      ? `${callIdKey}:${state.pendingToolName}`
      : `${state.pendingToolName}:${JSON.stringify(state.pendingToolResult ?? null).slice(0, 120)}`;
    if (!state.executedToolSignatures) {
      state.executedToolSignatures = new Set<string>();
    }
    if (!state.executedToolSignatures.has(sig)) {
      state.executedToolSignatures.add(sig);
      if (isOk && state.pendingToolName) {
        executeCopilotToolSideEffects({
          toolName: state.pendingToolName,
          args: resolvedEvArgs,
          result: state.pendingToolResult,
          ok: true,
        });
      }
    }
  } else if (evType === "plan_updated" && data.plan !== undefined) {
    onPlanUpdated?.(data.plan);
  } else if (evType === "done" || evType === "final" || evType === "final_answer") {
    setActiveToolName(null);
    if (data.plan !== undefined) {
      onPlanUpdated?.(data.plan);
    }
    const doneSummary = parseAgentTurnSummary(data.turnSummary);
    if (doneSummary) {
      state.turnSummary = doneSummary;
    }
    if (typeof data.text === "string" && !state.accumulatedText) {
      state.accumulatedText = data.text;
    }
    if (state.liveSteps && state.liveSteps.length > 0) {
      state.liveSteps = finalizeLiveSteps(state.liveSteps);
      setLiveSteps?.([...state.liveSteps]);
    }
  }

  const finalizedSteps = state.liveSteps && state.liveSteps.length > 0 ? [...state.liveSteps] : undefined;
  const hasPendingActions = Boolean(state.pendingActions && state.pendingActions.length > 0);
  const shouldSyncMessage =
    Boolean(state.accumulatedText) ||
    Boolean(state.pendingToolResult) ||
    Boolean(state.turnSummary) ||
    hasPendingActions ||
    Boolean(finalizedSteps && (evType === "done" || evType === "final" || evType === "final_answer"));

  if (shouldSyncMessage) {
    const { cleanText, suggestions } = extractSuggestions(state.accumulatedText);
    const hasCompletedServerTools = Boolean(
      state.toolCalls && state.toolCalls.length > 0 && !state.pendingAction && !hasPendingActions,
    );
    const shouldClearLocalProposal =
      (Boolean(state.undoBatchId) || hasCompletedServerTools) &&
      !state.pendingAction &&
      !hasPendingActions;
    const effectiveAction =
      state.pendingAction ??
      (!shouldClearLocalProposal && localPendingAction
        ? { ...localPendingAction, payload: { ...(localPendingAction.payload || {}) } }
        : undefined);
    const effectiveActions: CopilotActionProposalItem[] | undefined =
      state.pendingActions && state.pendingActions.length > 0
        ? [...state.pendingActions]
        : effectiveAction
          ? [effectiveAction]
          : undefined;
    setAndTrackMessages((prev) =>
      prev.map((m): CopilotChatMessage =>
        m.id === assistantMsgId
          ? {
              ...m,
              text: cleanText,
              actionProposal: shouldClearLocalProposal
                ? undefined
                : (effectiveAction ?? m.actionProposal),
              actionProposals: shouldClearLocalProposal
                ? undefined
                : (effectiveActions ?? m.actionProposals),
              configDiffProposal: state.pendingConfigDiff ?? m.configDiffProposal,
              secretPrompt: state.pendingSecretPrompt ?? m.secretPrompt,
              citation:
                state.pendingConfigDiff || state.pendingSecretPrompt || m.configDiffProposal || m.secretPrompt
                  ? undefined
                  : (m.citation ?? "Клинический протокол СтАР"),
              suggestedReplies: suggestions,
              toolResult: state.pendingToolResult ?? m.toolResult,
              toolName: state.pendingToolName ?? m.toolName,
              ...(finalizedSteps ? { executedSteps: finalizedSteps } : {}),
              ...(state.turnSummary ? { turnSummary: state.turnSummary } : {}),
            }
          : m,
      ),
    );
  }
}

export function dispatchAppliedProposalToClinicalEvents(params: {
  act: NonNullable<CopilotChatMessage["actionProposal"]>;
  ctxSnapshot: StudioContextSnapshot;
  addProtocolMemory: (category: "protocols", fact: string) => void;
}): void {
  if (typeof window === "undefined") return;
  const { act, ctxSnapshot, addProtocolMemory } = params;
  const payload = act.payload || {};
  const rawTooth = payload.tooth ?? payload.toothNumber ?? ctxSnapshot.activeTooth;
  const targetTooth = Number(rawTooth) || undefined;
  const targetDiag =
    readOptionalStringProp(payload, "diagnosis") ||
    act.description ||
    (targetTooth ? `Клинический статус (Зуб ${targetTooth})` : "Клинический статус");
  const targetPlan =
    readOptionalStringProp(payload, "treatmentPlan") ||
    readOptionalStringProp(payload, "plan") ||
    (act.description ? `План: ${act.description}` : "План лечения");
  const stateCode =
    readOptionalStringProp(payload, "state") || readOptionalStringProp(payload, "status");
  const icdCode =
    readOptionalStringProp(payload, "diagnosisIcd10") || readOptionalStringProp(payload, "icd10");
  const isVisitOpen = Boolean(
    ctxSnapshot.activeVisitId || window.__useVisitStore?.getState()?.visitNoteForm,
  );
  if (isVisitOpen) {
    emitClinicEvent("soap:apply-protocol", {
          tooth: targetTooth,
          toothNumber: targetTooth,
          state: stateCode,
          diagnosis: targetDiag,
          diagnosisIcd10: icdCode,
          treatmentPlan: targetPlan,
          finding: targetTooth
            ? { toothNumber: targetTooth, state: stateCode || "caries", icd10Override: icdCode }
            : undefined,
        });
    showToast("Клиническое действие применено в карту приёма", "success");
  } else {
    const toothSuffix = targetTooth ? ` (Зуб ${targetTooth})` : "";
    addProtocolMemory("protocols", `Протокол [${targetDiag}]: ${targetPlan}${toothSuffix}`);
    showToast("Визит не открыт: протокол сохранён в памяти ассистента.", "info");
  }
  if (targetTooth) {
    emitClinicEvent("odontogram:update", {
          patientId: ctxSnapshot.patientId,
          toothNumber: targetTooth,
          status: stateCode || "caries",
        });
  }
}

export async function executePrimaryProposalAction(params: {
  action?: CopilotChatMessage["actionProposal"] | undefined;
  messages: CopilotChatMessage[];
  appliedActionIds: Set<string>;
  ctxSnapshot: StudioContextSnapshot;
  activeThreadId: string;
  runtimeMode: string;
  executeConfirm: (opts: {
    callId: string;
    decision: "confirm";
    actionName: string;
    actionArgs: Record<string, unknown>;
    patientId?: string | undefined;
    sessionId?: string | undefined;
    runtimeMode: string;
  }) => Promise<{
    ok: boolean;
    error?: string | undefined;
    result?: unknown | undefined;
    data?: unknown | undefined;
    undoBatchId?: string | undefined;
  }>;
  isDemoMode: boolean;
  addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => void;
  addProtocolMemory: (category: "protocols", fact: string) => void;
  setActionError: (err: string | null) => void;
  onSuccessApplied: (actId: string) => void;
  onUndoBatchDetected?: ((batch: Omit<CopilotUndoBatchRecord, "createdAt">) => void) | undefined;
  onResumeAfterConfirm?: ((summaryRu: string) => void | Promise<void>) | undefined;
}): Promise<void> {
  const {
    action, messages, appliedActionIds, ctxSnapshot, activeThreadId, runtimeMode,
    executeConfirm, isDemoMode, addToolLog, addProtocolMemory, setActionError,
    onSuccessApplied, onUndoBatchDetected, onResumeAfterConfirm,
  } = params;
  setActionError(null);
  const act =
    action ??
    [...messages]
      .reverse()
      .find(
        (m) =>
          m.role === "assistant" &&
          m.actionProposal &&
          !m.applied &&
          !appliedActionIds.has(m.actionProposal.id),
      )?.actionProposal;
  if (!act) {
    showToast("Нет активных предложений для применения", "info");
    return;
  }
  const apiRuntimeMode =
    runtimeMode === "desktop_native"
      ? "desktop_native"
      : runtimeMode === "android_capacitor"
        ? "android_capacitor"
        : "web_browser";
  try {
    let confirmedData: unknown = undefined;
    if (act.id || act.toolName) {
      const confirmResult = await executeConfirm({
        callId: act.id,
        decision: "confirm",
        actionName: act.toolName,
        actionArgs: act.payload || {},
        patientId: ctxSnapshot.patientId || undefined,
        sessionId: activeThreadId || undefined,
        runtimeMode: apiRuntimeMode,
      });
      if (!confirmResult.ok && !isDemoMode) {
        const msg = confirmResult.error || `Не удалось подтвердить действие «${act.toolName}»`;
        addToolLog({
          toolName: act.toolName,
          category: "clinical",
          status: "rejected",
          args: act.payload || {},
          resultSummary: `Ошибка подтверждения: ${msg}`,
        });
        setActionError(msg);
        showToast(msg, "error");
        return;
      }
      confirmedData = confirmResult.result ?? confirmResult.data;
      if (confirmResult.undoBatchId && isStrictUuid(confirmResult.undoBatchId)) {
        onUndoBatchDetected?.({
          undoBatchId: confirmResult.undoBatchId,
          summaryRu: act.description || `Подтверждено: ${act.toolName}`,
        });
      }
      addToolLog({
        toolName: act.toolName,
        category: "clinical",
        status: "success",
        args: act.payload || {},
        resultSummary: `Подтверждено: ${act.toolName}`,
      });
    }
    executeCopilotToolSideEffects({
      toolName: act.toolName,
      args: act.payload || {},
      result: confirmedData,
      ok: true,
    });
    if (isClinicalProtocolProposalTool(act.toolName, act.payload)) {
      dispatchAppliedProposalToClinicalEvents({ act, ctxSnapshot, addProtocolMemory });
    } else {
      showToast("Подтверждённое действие выполнено", "success");
    }
    onSuccessApplied(act.id);
    if (onResumeAfterConfirm) {
      const summary =
        (isPlainRecord(confirmedData) ? readOptionalStringProp(confirmedData, "message") : undefined) ??
        act.description ??
        act.toolName;
      await onResumeAfterConfirm(summary);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Не удалось применить действие в карту";
    setActionError(msg);
    showToast(msg, "error");
  }
}

export async function executeBatchProposalActions(params: {
  actions: readonly CopilotActionProposalItem[];
  appliedActionIds: Set<string>;
  ctxSnapshot: StudioContextSnapshot;
  activeThreadId: string;
  runtimeMode: string;
  executeConfirm: (opts: {
    callId: string;
    decision: "confirm";
    actionName: string;
    actionArgs: Record<string, unknown>;
    patientId?: string | undefined;
    sessionId?: string | undefined;
    runtimeMode: string;
  }) => Promise<{
    ok: boolean;
    error?: string | undefined;
    result?: unknown | undefined;
    data?: unknown | undefined;
    undoBatchId?: string | undefined;
  }>;
  isDemoMode: boolean;
  addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => void;
  addProtocolMemory: (category: "protocols", fact: string) => void;
  setActionError: (err: string | null) => void;
  onSuccessApplied: (actId: string) => void;
  onProgress?: ((current: number, total: number) => void) | undefined;
  onUndoBatchDetected?: ((batch: Omit<CopilotUndoBatchRecord, "createdAt">) => void) | undefined;
  onResumeAfterConfirm?: ((summaryRu: string) => void | Promise<void>) | undefined;
}): Promise<{ readonly confirmedCount: number; readonly failedActionId?: string | undefined }> {
  const {
    actions,
    appliedActionIds,
    ctxSnapshot,
    activeThreadId,
    runtimeMode,
    executeConfirm,
    isDemoMode,
    addToolLog,
    addProtocolMemory,
    setActionError,
    onSuccessApplied,
    onProgress,
    onUndoBatchDetected,
    onResumeAfterConfirm,
  } = params;
  setActionError(null);
  const pending = actions.filter((act) => !appliedActionIds.has(act.id));
  if (pending.length === 0) {
    showToast("Все действия из списка уже применены", "info");
    return { confirmedCount: 0 };
  }
  const apiRuntimeMode =
    runtimeMode === "desktop_native"
      ? "desktop_native"
      : runtimeMode === "android_capacitor"
        ? "android_capacitor"
        : "web_browser";
  const summaries: string[] = [];
  let confirmedCount = 0;

  for (let idx = 0; idx < pending.length; idx += 1) {
    const act = pending[idx];
    if (!act) continue;
    onProgress?.(idx + 1, pending.length);
    try {
      const confirmResult = await executeConfirm({
        callId: act.id,
        decision: "confirm",
        actionName: act.toolName,
        actionArgs: act.payload || {},
        patientId: ctxSnapshot.patientId || undefined,
        sessionId: activeThreadId || undefined,
        runtimeMode: apiRuntimeMode,
      });
      if (!confirmResult.ok && !isDemoMode) {
        const msg = confirmResult.error || `Не удалось подтвердить действие «${act.toolName}»`;
        addToolLog({
          toolName: act.toolName,
          category: "clinical",
          status: "rejected",
          args: act.payload || {},
          resultSummary: `Ошибка подтверждения: ${msg}`,
        });
        setActionError(msg);
        showToast(msg, "error");
        return { confirmedCount, failedActionId: act.id };
      }
      const confirmedData = confirmResult.result ?? confirmResult.data;
      if (confirmResult.undoBatchId && isStrictUuid(confirmResult.undoBatchId)) {
        onUndoBatchDetected?.({
          undoBatchId: confirmResult.undoBatchId,
          summaryRu: act.description || `Подтверждено: ${act.toolName}`,
        });
      }
      addToolLog({
        toolName: act.toolName,
        category: "clinical",
        status: "success",
        args: act.payload || {},
        resultSummary: `Подтверждено: ${act.toolName}`,
      });
      executeCopilotToolSideEffects({
        toolName: act.toolName,
        args: act.payload || {},
        result: confirmedData,
        ok: true,
      });
      if (isClinicalProtocolProposalTool(act.toolName, act.payload)) {
        dispatchAppliedProposalToClinicalEvents({ act, ctxSnapshot, addProtocolMemory });
      }
      onSuccessApplied(act.id);
      confirmedCount += 1;
      const summary =
        (isPlainRecord(confirmedData) ? readOptionalStringProp(confirmedData, "message") : undefined) ??
        act.description ??
        act.toolName;
      summaries.push(summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось применить пакет действий";
      setActionError(msg);
      showToast(msg, "error");
      return { confirmedCount, failedActionId: act.id };
    }
  }

  if (confirmedCount > 0) {
    showToast(`Выполнено действий: ${confirmedCount}`, "success");
    if (onResumeAfterConfirm) {
      await onResumeAfterConfirm(summaries.join("; "));
    }
  }
  return { confirmedCount };
}
