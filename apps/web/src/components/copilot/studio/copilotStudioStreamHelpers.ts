/**
 * copilotStudioStreamHelpers.ts — SSE event processing and clinical workspace
 * event dispatching for CopilotStudioModal (Mandates 8b, 8be, 8zq).
 */

import { showToast } from "../../GlobalToast";
import type { CopilotUndoBatchRecord, ToolExecutionLog } from "../../../store/copilotStore";
import {
  type ConfigDiffProposal,
  type CopilotChatMessage,
  type StudioContextSnapshot,
  extractSuggestions,
} from "./copilotStudioHelpers";
import type { ConfigDiffPatchInput } from "../ConfigDiffPreviewCard";
import type { ConfiguratorDiffEntryDto } from "../client/c1c4ConfiguratorApi";
import type { SecretInputPromptPayload } from "../SecretInputSheet";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";

export interface CopilotStreamToolCallRecord {
  readonly toolName: string;
  readonly args?: Record<string, unknown> | undefined;
  readonly result: unknown;
}

export interface SseProcessState {
  accumulatedText: string;
  accumulatedThought: string;
  pendingAction?: CopilotChatMessage["actionProposal"] | undefined;
  pendingConfigDiff?: ConfigDiffProposal | undefined;
  pendingSecretPrompt?: SecretInputPromptPayload | undefined;
  pendingToolResult?: unknown | undefined;
  pendingToolName?: string | undefined;
  toolCalls?: CopilotStreamToolCallRecord[] | undefined;
  resolvedServerSessionId: string;
  undoBatchId?: string | undefined;
  executedToolSignatures?: Set<string> | undefined;
}

export function formatToolCallsBriefSummary(
  toolCalls: readonly CopilotStreamToolCallRecord[],
): string {
  if (toolCalls.length === 0) return "";
  const lines = toolCalls.map((tc) => {
    const rec = isPlainRecord(tc.result) ? tc.result : undefined;
    const msg =
      typeof rec?.message === "string" && rec.message.trim()
        ? rec.message.trim()
        : typeof rec?.error === "string" && rec.error.trim()
          ? rec.error.trim()
          : "";
    const statusLabel =
      rec?.status === "confirmation_required"
        ? "ожидает подтверждения"
        : rec?.success === false || rec?.ok === false
          ? "ошибка"
          : "выполнено";
    return msg ? `- ${tc.toolName} (${statusLabel}): ${msg}` : `- ${tc.toolName} (${statusLabel})`;
  });
  return `Результаты действий:\n${lines.join("\n")}`;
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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function processCopilotSseEvent(params: {
  event: string;
  data: Record<string, unknown>;
  state: SseProcessState;
  assistantMsgId: string;
  localPendingAction?: CopilotChatMessage["actionProposal"] | undefined;
  setActiveToolName: (name: string | null) => void;
  setCurrentThought: (thought: string) => void;
  setActiveDiff: (diff: {
    id: string;
    title: string;
    targetEntity: string;
    beforeText: string;
    afterText: string;
    applied: boolean;
  }) => void;
  addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => void;
  onUndoBatchDetected?: ((batch: Omit<CopilotUndoBatchRecord, "createdAt">) => void) | undefined;
  onSecretPromptDetected?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  setAndTrackMessages: (
    updater: CopilotChatMessage[] | ((prev: CopilotChatMessage[]) => CopilotChatMessage[]),
  ) => void;
  defaultToolName: string;
}): void {
  const {
    event, data, state, assistantMsgId, localPendingAction,
    setActiveToolName, setCurrentThought, setActiveDiff,
    addToolLog, onUndoBatchDetected, onSecretPromptDetected, setAndTrackMessages, defaultToolName,
  } = params;
  const evType = typeof data.type === "string" ? data.type : event;
  if (typeof data.sessionId === "string" && UUID_REGEX.test(data.sessionId)) {
    state.resolvedServerSessionId = data.sessionId;
  }
  const evUndoBatch =
    typeof data.undoBatchId === "string" && UUID_REGEX.test(data.undoBatchId)
      ? data.undoBatchId
      : isPlainRecord(data.result) &&
          typeof data.result.undoBatchId === "string" &&
          UUID_REGEX.test(data.result.undoBatchId)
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
  } else if (
    (evType === "thought" || evType === "thinking" || evType === "reasoning") &&
    typeof data.text === "string"
  ) {
    state.accumulatedThought += data.text;
    setCurrentThought(state.accumulatedThought);
  } else if (
    evType === "confirmation_required" ||
    evType === "tool_call_started" ||
    evType === "tool_start"
  ) {
    const toolName = String(data.tool || data.name || defaultToolName);
    setActiveToolName(toolName);
    const desc =
      typeof data.descriptionRu === "string" ? data.descriptionRu : `Действие: ${toolName}`;
    if (evType === "confirmation_required") {
      if (toolName === "apply_clinic_settings_batch") {
        const patches = extractConfigPatchesFromRecord(evArgs.patches);
        state.pendingConfigDiff = {
          id: String(data.callId || `cfg-diff-${Date.now()}`),
          patches,
          reason: typeof evArgs.reason === "string" ? evArgs.reason : desc,
          confirmToken: typeof evArgs.confirmToken === "string" ? evArgs.confirmToken : undefined,
        };
      } else {
        state.pendingAction = {
          id: String(data.callId || `act-${Date.now()}`),
          toolName,
          description: desc,
          payload: evArgs,
        };
      }
    }
    addToolLog({
      toolName,
      category: "clinical",
      status: "pending",
      args: evArgs,
      resultSummary: desc,
    });
  } else if (
    evType === "tool_end" ||
    evType === "tool_call_finished" ||
    evType === "tool_result"
  ) {
    setActiveToolName(null);
    state.pendingToolName = String(
      data.name || data.tool || state.pendingAction?.toolName || "",
    );
    state.pendingToolResult = data.result ?? data.data ?? data.payload;
    if (!state.toolCalls) {
      state.toolCalls = [];
    }
    if (state.pendingToolName) {
      state.toolCalls.push({
        toolName: state.pendingToolName,
        ...(Object.keys(evArgs).length > 0 ? { args: evArgs } : {}),
        result: state.pendingToolResult,
      });
    }
    const secretPrompt = extractSecretPromptFromResult(state.pendingToolResult);
    if (secretPrompt) {
      state.pendingSecretPrompt = secretPrompt;
      onSecretPromptDetected?.(secretPrompt);
    }
    if (state.pendingToolName === "apply_clinic_settings_batch" && isPlainRecord(state.pendingToolResult)) {
      const patches = extractConfigPatchesFromRecord(
        state.pendingToolResult.patches ?? evArgs.patches,
      );
      const initialDiffs = extractConfigDiffsFromRecord(state.pendingToolResult.diffs);
      if (patches.length > 0 || initialDiffs.length > 0) {
        state.pendingConfigDiff = {
          id: String(data.callId || `cfg-diff-${Date.now()}`),
          patches,
          initialDiffs,
          reason:
            readOptionalStringProp(state.pendingToolResult, "reason") ??
            readOptionalStringProp(evArgs, "reason") ??
            "Предпросмотр изменений настроек клиники",
        };
        state.pendingAction = undefined;
      }
    }
    if (
      evArgs.beforeText ||
      evArgs.afterText ||
      state.pendingToolName.includes("file") ||
      state.pendingToolName.includes("workstation")
    ) {
      const targetFile = String(
        evArgs.targetEntity || evArgs.path || evArgs.file || "workstation_document.txt",
      );
      const resultText =
        typeof state.pendingToolResult === "string"
          ? state.pendingToolResult
          : JSON.stringify(state.pendingToolResult, null, 2);
      setActiveDiff({
        id: `diff-${Date.now()}`,
        title: `Изменения файла: ${targetFile.split(/[/\\]/).pop() || targetFile}`,
        targetEntity: targetFile,
        beforeText: String(evArgs.beforeText || "(Исходное состояние файла)"),
        afterText: String(evArgs.afterText || evArgs.content || resultText || ""),
        applied: false,
      });
    }
    addToolLog({
      toolName: state.pendingToolName,
      category: "clinical",
      status: "success",
      args: evArgs,
      resultSummary: `Выполнен: ${state.pendingToolName}`,
    });
    const sig = `${state.pendingToolName}:${JSON.stringify(state.pendingToolResult ?? null).slice(0, 120)}`;
    if (!state.executedToolSignatures) {
      state.executedToolSignatures = new Set<string>();
    }
    if (!state.executedToolSignatures.has(sig)) {
      state.executedToolSignatures.add(sig);
      const isOk =
        data.ok !== false &&
        data.status !== "failed" &&
        !(isPlainRecord(state.pendingToolResult) && state.pendingToolResult.success === false);
      if (isOk && state.pendingToolName) {
        executeCopilotToolSideEffects({
          toolName: state.pendingToolName,
          args: evArgs,
          result: state.pendingToolResult,
          ok: true,
        });
      }
    }
  } else if (
    (evType === "done" || evType === "final" || evType === "final_answer") &&
    typeof data.text === "string" &&
    !state.accumulatedText
  ) {
    setActiveToolName(null);
    state.accumulatedText = data.text;
  }

  if (state.accumulatedText || state.pendingToolResult) {
    const { cleanText, suggestions } = extractSuggestions(state.accumulatedText);
    const effectiveAction =
      state.pendingAction ??
      (!state.undoBatchId && localPendingAction
        ? { ...localPendingAction, payload: { ...(localPendingAction.payload || {}) } }
        : undefined);
    setAndTrackMessages((prev) =>
      prev.map((m): CopilotChatMessage =>
        m.id === assistantMsgId
          ? {
              ...m,
              text: cleanText,
              actionProposal: state.undoBatchId && !state.pendingAction
                ? undefined
                : (effectiveAction ?? m.actionProposal),
              configDiffProposal: state.pendingConfigDiff ?? m.configDiffProposal,
              secretPrompt: state.pendingSecretPrompt ?? m.secretPrompt,
              citation:
                state.pendingConfigDiff || state.pendingSecretPrompt || m.configDiffProposal || m.secretPrompt
                  ? undefined
                  : (m.citation ?? "Клинический протокол СтАР"),
              suggestedReplies: suggestions,
              toolResult: state.pendingToolResult ?? m.toolResult,
              toolName: state.pendingToolName ?? m.toolName,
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
  }) => Promise<{ ok: boolean; error?: string | undefined }>;
  isDemoMode: boolean;
  addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => void;
  addProtocolMemory: (category: "protocols", fact: string) => void;
  setActionError: (err: string | null) => void;
  onSuccessApplied: (actId: string) => void;
}): Promise<void> {
  const {
    action, messages, appliedActionIds, ctxSnapshot, activeThreadId, runtimeMode,
    executeConfirm, isDemoMode, addToolLog, addProtocolMemory, setActionError, onSuccessApplied,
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
      addToolLog({
        toolName: act.toolName,
        category: "clinical",
        status: "success",
        args: act.payload || {},
        resultSummary: `Подтверждено: ${act.toolName}`,
      });
    }
    dispatchAppliedProposalToClinicalEvents({ act, ctxSnapshot, addProtocolMemory });
    onSuccessApplied(act.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Не удалось применить действие в карту";
    setActionError(msg);
    showToast(msg, "error");
  }
}
