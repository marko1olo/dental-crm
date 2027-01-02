/**
 * copilotStudioStreamHelpers.ts — Studio SSE state dispatcher and clinical workspace
 * event dispatching for CopilotStudioModal (Mandates 8b, 8be, 8zq).
 *
 * All SSE parsing, metadata extraction, deduplication, and live-step accumulation
 * live in `../stream/copilotStreamProtocol.ts` (single SSOT).
 */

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
  resolveToolHumanLabel,
} from "../copilotToolHumanLabels";
import {
  createCopilotSseDedupeTracker,
  finalizeLiveSteps,
  isStrictSseUuid,
  mergeTaintedLabels,
  parseCopilotSseEvent,
  registerToolResultDedupe,
  registerToolStartDedupe,
  resolveToolLogCategory,
  resolveToolResultArgs,
  resolveToolResultDisplayMeta,
  safeJsonPreview,
  stripInterimStepNoteText,
  upgradeUnnamedLiveStepCallId,
  upsertLiveStepFromConfirmation,
  upsertLiveStepFromStepNote,
  upsertLiveStepFromToolResult,
  upsertLiveStepFromToolStart,
  type CopilotSseDedupeTracker,
  type ParsedConfirmationPayload,
  type ParsedToolResultPayload,
} from "../stream/copilotStreamProtocol";

export { finalizeLiveSteps };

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
  taintedLabels?: string[] | undefined;
  streamErrorMessage?: string | undefined;
  executedToolSignatures?: Set<string> | undefined;
  argsByCallId?: Map<string, Record<string, unknown>> | undefined;
  startedCallIds?: Set<string> | undefined;
  finishedCallIds?: Set<string> | undefined;
  dedupeTracker?: CopilotSseDedupeTracker | undefined;
}

function getOrCreateTracker(state: SseProcessState): CopilotSseDedupeTracker {
  if (!state.dedupeTracker) {
    state.dedupeTracker = createCopilotSseDedupeTracker();
  }
  return state.dedupeTracker;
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
  return isPlainRecord(evArgs.args) ? evArgs.args : evArgs;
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

function applyStudioConfirmationProposal(
  state: SseProcessState,
  payload: ParsedConfirmationPayload,
): void {
  if (isApplySettingsBatchToolCall(payload.toolName, payload.args, payload.domain, payload.action)) {
    const cfgArgs = resolveConfigArgsPayload(payload.args);
    const patches = extractConfigPatchesFromRecord(cfgArgs.patches ?? payload.args.patches);
    state.pendingConfigDiff = {
      id: payload.hasExplicitCallId ? payload.callId : `cfg-diff-${Date.now()}`,
      patches,
      reason:
        readOptionalStringProp(cfgArgs, "reason") ??
        readOptionalStringProp(payload.args, "reason") ??
        payload.descriptionRu,
      confirmToken:
        readOptionalStringProp(cfgArgs, "confirmToken") ??
        readOptionalStringProp(payload.args, "confirmToken"),
    };
    return;
  }
  const proposal: CopilotActionProposalItem = {
    id: payload.callId,
    toolName: payload.toolName,
    description: payload.descriptionRu,
    payload: payload.args,
  };
  state.pendingAction = proposal;
  if (!state.pendingActions) state.pendingActions = [];
  const existingProposalIdx = state.pendingActions.findIndex((p) => p.id === proposal.id);
  if (existingProposalIdx >= 0) {
    state.pendingActions[existingProposalIdx] = proposal;
  } else {
    state.pendingActions.push(proposal);
  }
}

const MUTATING_DIFF_FILE_TOOLS: ReadonlySet<string> = new Set([
  "write_clinical_file",
  "write_file",
  "replace_file_content",
  "edit_file",
  "patch_file",
]);

function isMutatingFileDiffTool(toolName: string): boolean {
  const normalized = toolName.trim().toLowerCase();
  if (MUTATING_DIFF_FILE_TOOLS.has(normalized)) return true;
  return (
    normalized.includes("replace_file") ||
    normalized.includes("edit_file") ||
    normalized.includes("patch_file") ||
    normalized.includes("write_clinical_file")
  );
}

function applyStudioConfigDiffPreview(
  state: SseProcessState,
  payload: ParsedToolResultPayload,
  resolvedEvArgs: Record<string, unknown>,
  domain?: string,
  action?: string,
): void {
  const resultRecord = isPlainRecord(payload.result)
    ? payload.result
    : isPlainRecord(state.pendingToolResult)
      ? state.pendingToolResult
      : undefined;
  if (
    !isApplySettingsBatchToolCall(payload.toolName, resolvedEvArgs, domain, action) ||
    !resultRecord
  ) {
    return;
  }
  const cfgArgs = resolveConfigArgsPayload(resolvedEvArgs);
  const resultArgs = isPlainRecord(resultRecord.args)
    ? resolveConfigArgsPayload(resultRecord.args)
    : undefined;
  const previewRec = isPlainRecord(resultRecord.preview)
    ? resultRecord.preview
    : undefined;
  const patches = extractConfigPatchesFromRecord(
    resultRecord.patches ??
      previewRec?.patches ??
      resultArgs?.patches ??
      cfgArgs.patches ??
      resolvedEvArgs.patches,
  );
  const initialDiffs = extractConfigDiffsFromRecord(
    resultRecord.diffs ?? previewRec?.diffs,
  );
  if (patches.length === 0 && initialDiffs.length === 0) return;
  state.pendingConfigDiff = {
    id: payload.hasExplicitCallId ? payload.callId : `cfg-diff-${Date.now()}`,
    patches,
    initialDiffs,
    reason:
      readOptionalStringProp(resultRecord, "reason") ??
      (resultArgs ? readOptionalStringProp(resultArgs, "reason") : undefined) ??
      readOptionalStringProp(cfgArgs, "reason") ??
      readOptionalStringProp(resolvedEvArgs, "reason") ??
      "Предпросмотр изменений настроек клиники",
  };
  state.pendingAction = undefined;
}

export interface ProcessCopilotSseEventParams {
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
  onTaintedLabelsDetected?: ((labels: readonly string[]) => void) | undefined;
  onSecretPromptDetected?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  onPlanUpdated?: ((plan: unknown) => void) | undefined;
  setAndTrackMessages: (
    updater: CopilotChatMessage[] | ((prev: CopilotChatMessage[]) => CopilotChatMessage[]),
  ) => void;
  defaultToolName: string;
}

function appendStreamNoticeText(state: SseProcessState, notice: string): void {
  const existing = state.accumulatedText.trim();
  state.accumulatedText = existing ? `${existing}\n\n${notice}` : notice;
}

export function processCopilotSseEvent(params: ProcessCopilotSseEventParams): void {
  const {
    event, data, state, assistantMsgId, localPendingAction,
    setActiveToolName, setCurrentThought, setLiveSteps, setActiveDiff,
    addToolLog, onRunStarted, onSessionResolved, onUndoBatchDetected,
    onTaintedLabelsDetected, onSecretPromptDetected, onPlanUpdated,
    setAndTrackMessages, defaultToolName,
  } = params;
  const tracker = getOrCreateTracker(state);
  const parsed = parseCopilotSseEvent(event, data, {
    defaultToolName,
    fallbackToolName: state.pendingAction?.toolName ?? "",
  });
  syncCacheTelemetryFromEvent(parsed.eventType, data);

  if (parsed.meta.sessionId) {
    state.resolvedServerSessionId = parsed.meta.sessionId;
    onSessionResolved?.(parsed.meta.sessionId);
  }
  if (parsed.meta.runId && state.activeRunId !== parsed.meta.runId) {
    state.activeRunId = parsed.meta.runId;
    onRunStarted?.(parsed.meta.runId);
  }
  if (parsed.meta.undoBatch && state.undoBatchId !== parsed.meta.undoBatch.undoBatchId) {
    state.undoBatchId = parsed.meta.undoBatch.undoBatchId;
    onUndoBatchDetected?.(parsed.meta.undoBatch);
  }
  if (parsed.meta.taintedLabels.length > 0) {
    const merged = mergeTaintedLabels(state.taintedLabels ?? tracker.taintedLabels, parsed.meta.taintedLabels);
    if (merged.added) {
      state.taintedLabels = [...merged.merged];
      for (const label of merged.merged) tracker.taintedLabels.add(label);
      onTaintedLabelsDetected?.(merged.merged);
    }
  }

  let forceMessageSync = false;
  const { body } = parsed;
  switch (body.kind) {
    case "token":
      state.accumulatedText += body.text;
      break;
    case "step_note": {
      state.accumulatedText = stripInterimStepNoteText(
        state.accumulatedText,
        body.payload.text,
        body.payload.replacesStreamedInterim,
      );
      const res = upsertLiveStepFromStepNote(state.liveSteps ?? [], body.payload);
      if (res.added) {
        state.liveSteps = res.steps;
        setLiveSteps?.([...state.liveSteps]);
      }
      break;
    }
    case "turn_summary":
      if (body.summary) state.turnSummary = body.summary;
      break;
    case "thought":
      state.accumulatedThought += body.text;
      setCurrentThought(state.accumulatedThought);
      break;
    case "compact_triggered":
      setCurrentThought(body.noticeRu);
      showToast(body.noticeRu, "info");
      break;
    case "status":
      if (body.statusText) setCurrentThought(body.statusText);
      break;
    case "confirmation_required": {
      const p = body.payload;
      setActiveToolName(p.toolName);
      if (!state.argsByCallId) state.argsByCallId = new Map<string, Record<string, unknown>>();
      if (p.hasExplicitCallId && Object.keys(p.args).length > 0) {
        state.argsByCallId.set(p.callId, p.args);
      }
      state.liveSteps = upsertLiveStepFromConfirmation(state.liveSteps ?? [], p);
      setLiveSteps?.([...state.liveSteps]);
      applyStudioConfirmationProposal(state, p);
      addToolLog({
        toolName: p.toolName,
        category: resolveToolLogCategory(p.humanMeta.category),
        status: "pending",
        args: p.args,
        resultSummary: p.descriptionRu,
      });
      break;
    }
    case "tool_start": {
      const p = body.payload;
      setActiveToolName(p.toolName);
      if (!state.argsByCallId) state.argsByCallId = new Map<string, Record<string, unknown>>();
      if (p.hasExplicitCallId && Object.keys(p.args).length > 0) {
        state.argsByCallId.set(p.callId, p.args);
      }
      const dedupe = registerToolStartDedupe(tracker, p, parsed.eventType);
      if (p.hasExplicitCallId) {
        if (!state.startedCallIds) state.startedCallIds = new Set<string>();
        state.startedCallIds.add(p.callId);
      }
      if (dedupe.isDuplicate) {
        if (dedupe.upgradedCallId) {
          state.liveSteps = upgradeUnnamedLiveStepCallId(
            state.liveSteps ?? [],
            p.toolName,
            dedupe.upgradedCallId,
          );
          setLiveSteps?.([...state.liveSteps]);
        }
        break;
      }
      state.liveSteps = upsertLiveStepFromToolStart(state.liveSteps ?? [], p);
      setLiveSteps?.([...state.liveSteps]);
      const desc = p.descriptionRu;
      addToolLog({
        toolName: p.toolName,
        category: resolveToolLogCategory(p.humanMeta.category),
        status: "pending",
        args: p.args,
        resultSummary: desc,
      });
      break;
    }
    case "tool_result": {
      setActiveToolName(null);
      const p = body.payload;
      const legacyCachedArgs = p.hasExplicitCallId ? state.argsByCallId?.get(p.callId) : undefined;
      const resolvedEvArgs =
        Object.keys(p.directArgs).length > 0
          ? p.directArgs
          : legacyCachedArgs ?? resolveToolResultArgs(tracker, p);
      state.pendingToolName = p.toolName;
      if (!p.isAwaitingConfirm) state.pendingToolResult = p.result;

      const displayMeta = resolveToolResultDisplayMeta(p, resolvedEvArgs, data);
      const dedupe = registerToolResultDedupe(tracker, p, parsed.eventType);
      if (p.hasExplicitCallId) {
        if (!state.finishedCallIds) state.finishedCallIds = new Set<string>();
        state.finishedCallIds.add(p.callId);
      }
      const alreadyFinished = dedupe.isDuplicate;

      if (p.toolName) {
        state.liveSteps = upsertLiveStepFromToolResult(state.liveSteps ?? [], {
          payload: p,
          domain: displayMeta.domain,
          action: displayMeta.action,
          humanMeta: displayMeta.humanMeta,
          resultSummaryRu: displayMeta.resultSummaryRu,
        });
        setLiveSteps?.([...state.liveSteps]);
      }

      if (!state.toolCalls) state.toolCalls = [];
      if (p.toolName && !alreadyFinished) {
        state.toolCalls.push({
          toolName: p.toolName,
          ...(Object.keys(resolvedEvArgs).length > 0 ? { args: resolvedEvArgs } : {}),
          result: p.result,
        });
      }
      const secretPrompt = extractSecretPromptFromResult(p.isAwaitingConfirm ? p.result : state.pendingToolResult);
      if (secretPrompt) {
        state.pendingSecretPrompt = secretPrompt;
        onSecretPromptDetected?.(secretPrompt);
      }
      applyStudioConfigDiffPreview(state, p, resolvedEvArgs, displayMeta.domain, displayMeta.action);

      if (p.isAwaitingConfirm && !state.pendingConfigDiff) {
        const resRec = isPlainRecord(p.result) ? p.result : undefined;
        const confirmCallId = p.hasExplicitCallId
          ? p.callId
          : (typeof resRec?.callId === "string" && resRec.callId.trim()) || `act-${Date.now()}`;
        const confirmArgs =
          isPlainRecord(resRec?.args) && Object.keys(resRec.args).length > 0
            ? resRec.args
            : resolvedEvArgs;
        applyStudioConfirmationProposal(state, {
          toolName: p.toolName || defaultToolName,
          callId: confirmCallId,
          hasExplicitCallId: Boolean(p.hasExplicitCallId || (typeof resRec?.callId === "string" && resRec.callId.trim())),
          args: confirmArgs,
          ...(displayMeta.domain ? { domain: displayMeta.domain } : {}),
          ...(displayMeta.action ? { action: displayMeta.action } : {}),
          descriptionRu: displayMeta.resultSummaryRu || displayMeta.humanMeta.doneRu,
          humanMeta: displayMeta.humanMeta,
        });
      }

      if (
        !alreadyFinished &&
        (resolvedEvArgs.beforeText ||
          resolvedEvArgs.afterText ||
          isMutatingFileDiffTool(p.toolName))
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
            : safeJsonPreview(state.pendingToolResult, 4000);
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
      if (!alreadyFinished) {
        addToolLog({
          toolName: p.toolName,
          category: resolveToolLogCategory(displayMeta.humanMeta.category),
          status: p.isAwaitingConfirm ? "pending" : p.isOk ? "success" : "rejected",
          args: resolvedEvArgs,
          ...(p.durationMs !== undefined ? { durationMs: p.durationMs } : {}),
          resultSummary: displayMeta.resultSummaryRu || displayMeta.humanMeta.doneRu,
        });
      }
      const sig = p.hasExplicitCallId
        ? `${p.callId}:${p.toolName}`
        : `${p.toolName}:${safeJsonPreview(state.pendingToolResult)}`;
      if (!state.executedToolSignatures) state.executedToolSignatures = new Set<string>();
      if (!state.executedToolSignatures.has(sig)) {
        state.executedToolSignatures.add(sig);
        if (p.isOk && p.toolName) {
          executeCopilotToolSideEffects({
            toolName: p.toolName,
            args: resolvedEvArgs,
            result: state.pendingToolResult,
            ok: true,
          });
        }
      }
      break;
    }
    case "plan_updated":
      if (body.plan !== undefined) onPlanUpdated?.(body.plan);
      break;
    case "done":
      setActiveToolName(null);
      if (body.payload.hasPlan) onPlanUpdated?.(body.payload.plan);
      if (body.payload.turnSummary) state.turnSummary = body.payload.turnSummary;
      if (body.payload.text && !state.accumulatedText) {
        state.accumulatedText = body.payload.text;
      }
      if (state.liveSteps && state.liveSteps.length > 0) {
        state.liveSteps = finalizeLiveSteps(state.liveSteps);
        setLiveSteps?.([...state.liveSteps]);
      }
      forceMessageSync = Boolean(state.liveSteps && state.liveSteps.length > 0);
      break;
    case "budget_exceeded":
      setActiveToolName(null);
      state.streamErrorMessage = body.messageRu;
      appendStreamNoticeText(state, body.messageRu);
      forceMessageSync = true;
      break;
    case "error":
      setActiveToolName(null);
      state.streamErrorMessage = body.payload.rawMessage;
      appendStreamNoticeText(state, body.payload.displayMessage);
      forceMessageSync = true;
      break;
    default:
      break;
  }

  const finalizedSteps = state.liveSteps && state.liveSteps.length > 0 ? [...state.liveSteps] : undefined;
  const hasPendingActions = Boolean(state.pendingActions && state.pendingActions.length > 0);
  const shouldSyncMessage =
    forceMessageSync ||
    Boolean(state.accumulatedText) ||
    Boolean(state.pendingToolResult) ||
    Boolean(state.pendingConfigDiff) ||
    Boolean(state.pendingSecretPrompt) ||
    Boolean(state.turnSummary) ||
    hasPendingActions;

  if (!shouldSyncMessage) return;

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
                : m.citation,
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

function sanitizeHumanStep(raw: string | undefined): string {
  return raw ? raw.trim() : "";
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
  const validStateCode = stateCode?.trim() || undefined;
  if (isVisitOpen) {
    emitClinicEvent("soap:apply-protocol", {
      tooth: targetTooth,
      toothNumber: targetTooth,
      ...(validStateCode ? { state: validStateCode } : {}),
      diagnosis: targetDiag,
      diagnosisIcd10: icdCode,
      treatmentPlan: targetPlan,
      ...(targetTooth && validStateCode
        ? { finding: { toothNumber: targetTooth, state: validStateCode, icd10Override: icdCode } }
        : {}),
    });
    showToast("Клиническое действие применено в карту приёма", "success");
  } else {
    const toothSuffix = targetTooth ? ` (Зуб ${targetTooth})` : "";
    addProtocolMemory("protocols", `Протокол [${targetDiag}]: ${targetPlan}${toothSuffix}`);
    showToast("Визит не открыт: протокол сохранён в памяти ассистента.", "info");
  }
  if (targetTooth && validStateCode) {
    emitClinicEvent("odontogram:update", {
      patientId: ctxSnapshot.patientId,
      toothNumber: targetTooth,
      status: validStateCode,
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
      if (confirmResult.undoBatchId && isStrictSseUuid(confirmResult.undoBatchId)) {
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
    actions, appliedActionIds, ctxSnapshot, activeThreadId, runtimeMode,
    executeConfirm, isDemoMode, addToolLog, addProtocolMemory, setActionError,
    onSuccessApplied, onProgress, onUndoBatchDetected, onResumeAfterConfirm,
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
      if (confirmResult.undoBatchId && isStrictSseUuid(confirmResult.undoBatchId)) {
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
