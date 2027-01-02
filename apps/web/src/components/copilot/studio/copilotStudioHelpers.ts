/**
 * copilotStudioHelpers.ts — Session hydration, full chairside context snapshot,
 * and canonical tool execution for CopilotStudioModal (Mandates 8b, 8be, 8bm, 8bo).
 */

import {
  reduceCopilotEventLog,
  type CopilotSyncEvent,
} from "@dental/shared";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isPlainRecord } from "../../../utils/typeGuards";
import { showToast } from "../../GlobalToast";
import {
  markCopilotSessionTombstoned,
  type CopilotFocusedEntity,
  type CopilotMessage,
  type ToolExecutionLog,
} from "../../../store/copilotStore";
import {
  fetchCopilotSessionEventsWithStatus,
  fetchRemoteMessagesWithStatus,
} from "../../../store/copilotSessionApi";
import { parseActionProposal, parseJsonResponse, type CopilotUiMessage } from "../copilotTypes";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import type { ConfiguratorDiffEntryDto } from "../client/c1c4ConfiguratorApi";
import type { ConfigDiffPatchInput } from "../ConfigDiffPreviewCard";
import type { SecretInputPromptPayload } from "../SecretInputSheet";
import {
  type AgentStepOutcome,
  type AgentTurnSummary,
  type CopilotLiveStep,
  extractStepResultSummaryRu,
  parseAgentStepOutcome,
  parseAgentTurnSummary,
  resolveToolHumanLabel,
  sanitizeHumanStepText,
} from "../copilotToolHumanLabels";

export type CopilotStudioTab = "dialog" | "actions" | "memory";

export interface ConfigDiffProposal {
  readonly id: string;
  readonly patches: ReadonlyArray<ConfigDiffPatchInput>;
  readonly reason?: string | undefined;
  readonly initialDiffs?: ReadonlyArray<ConfiguratorDiffEntryDto> | undefined;
  readonly affectedSummaryRu?: string | undefined;
  readonly riskNoteRu?: string | undefined;
  readonly confirmToken?: string | undefined;
}

export interface CopilotActionProposalItem {
  id: string;
  toolName: string;
  description: string;
  payload: Record<string, unknown>;
}

export interface CopilotChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  citation?: string | undefined;
  timestamp: string;
  applied?: boolean | undefined;
  actionProposal?: CopilotActionProposalItem | undefined;
  actionProposals?: CopilotActionProposalItem[] | undefined;
  configDiffProposal?: ConfigDiffProposal | undefined;
  secretPrompt?: SecretInputPromptPayload | undefined;
  suggestedReplies?: string[] | undefined;
  toolResult?: unknown | undefined;
  toolName?: string | undefined;
  toolCalls?: ReadonlyArray<{
    toolName: string;
    args?: Record<string, unknown>;
    result: unknown;
    narrationRu?: string | undefined;
    stepOutcome?: AgentStepOutcome | undefined;
  }> | undefined;
  executedSteps?: ReadonlyArray<CopilotLiveStep> | undefined;
  turnSummary?: AgentTurnSummary | undefined;
  isOfflineFallback?: boolean | undefined;
}

export interface StudioContextSnapshot {
  patientId: string | null;
  patientName: string | null;
  patientBirthDate?: string | undefined;
  activeVisitId: string | null;
  activeTooth: number | null;
  activeDoctor: string | null;
  activeView: string;
  activeViewLabel: string;
  userRole?: string | undefined;
  clinicMode?: string | undefined;
  isSoloDoctor?: boolean | undefined;
  clinicTimezone?: string | undefined;
  todayDateKey?: string | undefined;
  todayScheduleSummary?: string | undefined;
  activeSurfaceSnapshot?: {
    readonly studioKind?: string | undefined;
    readonly subTab?: string | undefined;
    readonly entityId?: string | undefined;
    readonly entityType?: string | undefined;
    readonly periodFilter?: string | undefined;
    readonly activeShiftId?: string | undefined;
    readonly activeStudyUid?: string | undefined;
    readonly lastUiError?: string | undefined;
  } | undefined;
  toothFormula?: Record<string, string> | undefined;
  diagnosesByTooth?: Record<string, string> | undefined;
  selectedTeeth?: number[] | undefined;
  clinicalEmkContext?: {
    complaints?: string | undefined;
    anamnesis?: string | undefined;
    objectiveStatus?: string | undefined;
    diagnosis?: string | undefined;
    treatmentPlan?: string | undefined;
    recommendations?: string | undefined;
  } | undefined;
  allergies: string[] | undefined;
  somaticHistory: string | undefined;
  focusedEntity?: CopilotFocusedEntity | null | undefined;
  additionalContext?: Record<string, unknown> | undefined;
  clinicalContextNote: string | undefined;
}

export const DESKTOP_ONLY_TOOLS = new Set([
  "read_clinical_file",
  "read_local_clinical_file",
  "write_clinical_file",
  "replace_file_content",
  "search_workstation_files",
  "list_patient_study_directory",
  "open_patient_dropzone_folder",
  "run_workstation_command",
  "manage_task",
  "schedule",
  "launch_workstation_app",
  "capture_workstation_screen",
  "call_local_mcp_tool",
  "list_local_mcp_tools",
  "read_local_mcp_resource",
  "desktop_windows",
  "desktop_clipboard",
  "desktop_input",
  "desktop_ui_tree",
  "desktop_processes",
  "desktop_system_status",
]);

export function extractSuggestions(text: string): { cleanText: string; suggestions?: string[] | undefined } {
  const withoutTurnSummary = text.replace(/<<<TURN_SUMMARY:[\s\S]*?(?:>>>|$)/gi, "");
  const match = withoutTurnSummary.match(/<<<SUGGESTIONS:\s*(\[[\s\S]*?\])\s*>>>/);
  let suggestions: string[] | undefined;
  if (match && match[1]) {
    try {
      const parsed: unknown = JSON.parse(match[1]);
      if (Array.isArray(parsed)) {
        suggestions = parsed.filter((s): s is string => typeof s === "string");
      }
    } catch (err) {
      clientLogger.debug("[copilotStudioHelpers] Ignored malformed suggestions JSON:", err);
    }
  }
  return {
    cleanText: withoutTurnSummary.replace(/<<<SUGGESTIONS:[\s\S]*?(?:>>>|$)/g, "").trim(),
    suggestions,
  };
}

function parseConfigDiffProposal(raw: unknown): ConfigDiffProposal | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const r = raw;
  if (typeof r.id !== "string" || !Array.isArray(r.patches)) return undefined;
  const patches: ConfigDiffPatchInput[] = [];
  for (const p of r.patches) {
    if (isPlainRecord(p) && typeof p.key === "string") {
      const st = p.scopeType;
      const scopeType =
        st === "org" || st === "branch" || st === "workstation" || st === "user" ? st : undefined;
      patches.push({
        key: p.key,
        value: p.value,
        ...(scopeType ? { scopeType } : {}),
        ...(typeof p.scopeId === "string" || p.scopeId === null ? { scopeId: p.scopeId } : {}),
      });
    }
  }
  return {
    id: r.id,
    patches,
    ...(typeof r.reason === "string" ? { reason: r.reason } : {}),
    ...(typeof r.affectedSummaryRu === "string" ? { affectedSummaryRu: r.affectedSummaryRu } : {}),
    ...(typeof r.riskNoteRu === "string" ? { riskNoteRu: r.riskNoteRu } : {}),
    ...(typeof r.confirmToken === "string" ? { confirmToken: r.confirmToken } : {}),
  };
}

function parseSecretInputPrompt(raw: unknown): SecretInputPromptPayload | undefined {
  if (!isPlainRecord(raw) || typeof raw.secretKey !== "string") return undefined;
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

export function parseChatMsgs(
  list?: Array<CopilotChatMessage | CopilotUiMessage | CopilotMessage | Record<string, unknown>>,
): CopilotChatMessage[] {
  return (list || []).map((m, i) => {
    const rec: Record<string, unknown> = isPlainRecord(m) ? m : {};
    const raw =
      typeof rec.text === "string"
        ? rec.text
        : typeof rec.content === "string"
          ? rec.content
          : rec.kind === "tool"
            ? resolveToolHumanLabel(String(rec.name || "")).doneRu
            : "";
    const { cleanText, suggestions } = extractSuggestions(raw);
    const role = rec.role === "assistant" || rec.kind === "tool" ? "assistant" : "user";
    const replies = Array.isArray(rec.suggestedReplies)
      ? rec.suggestedReplies.filter((s): s is string => typeof s === "string")
      : suggestions;
    const rawConfigDiff = parseConfigDiffProposal(rec.configDiffProposal);
    const rawSecretPrompt = parseSecretInputPrompt(rec.secretPrompt);
    const rawToolCalls = Array.isArray(rec.toolCalls)
      ? rec.toolCalls.reduce<
          Array<{
            toolName: string;
            args?: Record<string, unknown>;
            result: unknown;
            narrationRu?: string | undefined;
            stepOutcome?: AgentStepOutcome | undefined;
          }>
        >(
          (acc, tc) => {
            if (!isPlainRecord(tc)) return acc;
            const rawName =
              typeof tc.toolName === "string" && tc.toolName.trim()
                ? tc.toolName.trim()
                : typeof tc.tool === "string" && tc.tool.trim()
                  ? tc.tool.trim()
                  : typeof tc.name === "string" && tc.name.trim()
                    ? tc.name.trim()
                    : "";
            if (!rawName) return acc;
            const narrationRu =
              typeof tc.narrationRu === "string" && tc.narrationRu.trim()
                ? sanitizeHumanStepText(tc.narrationRu)
                : undefined;
            const stepOutcome = parseAgentStepOutcome(tc.stepOutcome);
            acc.push({
              toolName: rawName,
              ...(isPlainRecord(tc.args) ? { args: tc.args } : {}),
              result: tc.result,
              ...(narrationRu ? { narrationRu } : {}),
              ...(stepOutcome ? { stepOutcome } : {}),
            });
            return acc;
          },
          [],
        )
      : undefined;
    const explicitSteps = Array.isArray(rec.executedSteps)
      ? rec.executedSteps.filter(
          (s): s is CopilotLiveStep =>
            isPlainRecord(s) &&
            typeof s.id === "string" &&
            typeof s.toolName === "string" &&
            typeof s.labelDoneRu === "string",
        )
      : undefined;
    const derivedSteps: CopilotLiveStep[] | undefined =
      explicitSteps && explicitSteps.length > 0
        ? explicitSteps
        : rawToolCalls && rawToolCalls.length > 0
          ? rawToolCalls.map((tc, idx): CopilotLiveStep => {
              const meta = resolveToolHumanLabel(tc.toolName, { args: tc.args });
              const resRec = isPlainRecord(tc.result) ? tc.result : undefined;
              const isAwaiting =
                tc.stepOutcome?.status === "awaiting_confirm" ||
                resRec?.status === "confirmation_required" ||
                resRec?.confirmationRequired === true ||
                resRec?.requiresConfirmation === true;
              const isOk =
                tc.stepOutcome !== undefined
                  ? tc.stepOutcome.status === "done"
                  : !(resRec?.success === false || resRec?.ok === false);
              const summaryRu = tc.stepOutcome?.whatDoneRu ?? extractStepResultSummaryRu({}, tc.result, isOk);
              return {
                id: `hydrated-step-${i}-${idx}`,
                kind: "tool",
                toolName: tc.toolName,
                category: meta.category,
                labelInProgressRu: meta.inProgressRu,
                labelDoneRu: meta.doneRu,
                ...(tc.narrationRu ? { narrationRu: tc.narrationRu } : {}),
                ...(tc.stepOutcome ? { outcome: tc.stepOutcome } : {}),
                status: isAwaiting ? "awaiting_confirm" : isOk ? "done" : "error",
                startedAtMs: 0,
                ...(summaryRu ? { resultSummaryRu: summaryRu } : {}),
                ...(meta.technicalCode ? { technicalCode: meta.technicalCode } : {}),
              };
            })
          : undefined;
    const parsedTurnSummary = parseAgentTurnSummary(rec.turnSummary);
    const parsedActionProposals = Array.isArray(rec.actionProposals)
      ? rec.actionProposals
          .map((item) => parseActionProposal(item))
          .filter((item): item is CopilotActionProposalItem => Boolean(item))
      : undefined;
    const parsedSingleAction = parseActionProposal(rec.actionProposal);
    return {
      id: typeof rec.id === "string" ? rec.id : typeof rec.callId === "string" ? rec.callId : `msg-${i}`,
      role,
      text: cleanText,
      timestamp: typeof rec.timestamp === "string" ? rec.timestamp : "10:00",
      applied: Boolean(rec.applied),
      citation: typeof rec.citation === "string" ? rec.citation : undefined,
      actionProposal: parsedSingleAction ?? parsedActionProposals?.[0],
      ...(parsedActionProposals && parsedActionProposals.length > 0
        ? { actionProposals: parsedActionProposals }
        : {}),
      configDiffProposal: rawConfigDiff,
      secretPrompt: rawSecretPrompt,
      suggestedReplies: replies,
      toolResult: rec.toolResult,
      toolName: typeof rec.toolName === "string" ? rec.toolName : undefined,
      ...(rawToolCalls && rawToolCalls.length > 0 ? { toolCalls: rawToolCalls } : {}),
      ...(derivedSteps && derivedSteps.length > 0 ? { executedSteps: derivedSteps } : {}),
      ...(parsedTurnSummary ? { turnSummary: parsedTurnSummary } : {}),
      isOfflineFallback: Boolean(rec.isOfflineFallback),
    };
  });
}

export function enrichMessagesWithEventLog(
  messages: CopilotChatMessage[],
  events: readonly CopilotSyncEvent[],
): CopilotChatMessage[] {
  if (messages.length === 0 || events.length === 0) return messages;
  const firstEvent = events[0];
  if (!firstEvent) return messages;
  const projection = reduceCopilotEventLog(
    firstEvent.sessionId,
    firstEvent.organizationId,
    events,
  );
  const stepsByRun = new Map<string, CopilotLiveStep[]>();
  const idxByRunCall = new Map<string, number>();

  for (const pm of projection.messages) {
    if (pm.role !== "tool" || !pm.runId) continue;
    let list = stepsByRun.get(pm.runId);
    if (!list) {
      list = [];
      stepsByRun.set(pm.runId, list);
    }
    if (pm.stepNote) {
      list.push({
        id: pm.id,
        kind: "note",
        toolName: "step_note",
        category: "system",
        labelInProgressRu: pm.stepNote,
        labelDoneRu: pm.stepNote,
        narrationRu: pm.stepNote,
        ...(pm.stepIteration !== undefined ? { iteration: pm.stepIteration } : {}),
        status: "done",
        startedAtMs: 0,
      });
      continue;
    }
    const toolName = pm.toolName || "tool";
    const meta = resolveToolHumanLabel(toolName, {
      args: pm.toolArgs ? { ...pm.toolArgs } : undefined,
    });
    const key = pm.toolCallId ? `${pm.runId}:${pm.toolCallId}` : "";
    const existingIdx = key ? idxByRunCall.get(key) : undefined;
    if (existingIdx !== undefined && list[existingIdx]) {
      const prev = list[existingIdx];
      list[existingIdx] = {
        ...prev,
        ...(pm.narrationRu ? { narrationRu: pm.narrationRu } : {}),
        ...(pm.stepOutcome ? { outcome: pm.stepOutcome } : {}),
        status: pm.stepOutcome?.status ?? (pm.toolOk === false ? "error" : "done"),
        ...(pm.stepOutcome?.whatDoneRu ? { resultSummaryRu: pm.stepOutcome.whatDoneRu } : {}),
      };
    } else {
      const nextIdx = list.length;
      list.push({
        id: pm.toolCallId || pm.id,
        kind: "tool",
        toolName,
        category: meta.category,
        labelInProgressRu: meta.inProgressRu,
        labelDoneRu: meta.doneRu,
        ...(pm.narrationRu ? { narrationRu: pm.narrationRu } : {}),
        ...(pm.stepOutcome ? { outcome: pm.stepOutcome } : {}),
        status: pm.stepOutcome?.status ?? (pm.toolOk === false ? "error" : "done"),
        startedAtMs: 0,
        ...(pm.stepOutcome?.whatDoneRu ? { resultSummaryRu: pm.stepOutcome.whatDoneRu } : {}),
        ...(meta.technicalCode ? { technicalCode: meta.technicalCode } : {}),
      });
      if (key) idxByRunCall.set(key, nextIdx);
    }
  }

  const projectedAssistants = projection.messages.filter((pm) => pm.role === "assistant");
  let assistantCursor = 0;

  return messages.map((msg) => {
    if (msg.role !== "assistant") return msg;
    const matchedProj = projectedAssistants[assistantCursor];
    assistantCursor += 1;
    if (!matchedProj) return msg;
    const runSteps = matchedProj.runId ? stepsByRun.get(matchedProj.runId) : undefined;
    const resolvedSummary: AgentTurnSummary | undefined =
      msg.turnSummary ??
      matchedProj.turnSummary ??
      (matchedProj.runId ? projection.turnSummariesByRunId?.[matchedProj.runId] : undefined);
    const mergedSteps =
      runSteps && runSteps.length > 0
        ? runSteps
        : msg.executedSteps;
    if (!mergedSteps && !resolvedSummary) return msg;
    return {
      ...msg,
      ...(mergedSteps ? { executedSteps: mergedSteps } : {}),
      ...(resolvedSummary ? { turnSummary: resolvedSummary } : {}),
    };
  });
}

export async function hydrateCopilotThreadMessages(sId: string): Promise<CopilotChatMessage[] | null> {
  try {
    const [msgsRes, deltaRes] = await Promise.all([
      fetchRemoteMessagesWithStatus(sId),
      fetchCopilotSessionEventsWithStatus(sId, 0, { limit: 300 }),
    ]);
    if (msgsRes.status === "not_found" || deltaRes.status === "not_found") {
      markCopilotSessionTombstoned(sId);
      return null;
    }
    const list = msgsRes.status === "ok" ? msgsRes.messages : null;
    const delta = deltaRes.status === "ok" ? deltaRes.data : null;
    if (!list?.length) return null;
    const baseMessages = parseChatMsgs(
      list.map((raw) => {
        const m = isPlainRecord(raw) ? raw : {};
        const role = m.role === "assistant" ? "assistant" : "user";
        const content = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : undefined;
        const createdAt = typeof m.createdAt === "string" ? m.createdAt : undefined;
        return {
          ...(typeof m.id === "string" ? { id: m.id } : {}),
          role,
          ...(content !== undefined ? { content } : {}),
          ...(Array.isArray(m.toolCalls) ? { toolCalls: m.toolCalls } : {}),
          timestamp: createdAt
            ? new Date(createdAt).toLocaleTimeString("ru-RU", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              })
            : undefined,
        };
      }),
    );
    return delta?.events.length
      ? enrichMessagesWithEventLog(baseMessages, delta.events)
      : baseMessages;
  } catch (err) {
    clientLogger.warn("[CopilotStudioModal] Hydrate session offline:", err);
    return null;
  }
}

export function resolveStudioContextSnapshot(params: {
  patientId?: string | null | undefined;
  patientName?: string | null | undefined;
  activeVisitId?: string | null | undefined;
  activeTooth?: number | null | undefined;
}): StudioContextSnapshot {
  const uiCtx = getCurrentCopilotUiContext();
  const isDemo = isDemoShowcaseMode() || isDemoPatientId(params.patientId);
  const resolvedPatientId = params.patientId ?? uiCtx.patientId ?? (isDemo ? "pat-36" : null);
  const resolvedPatientName =
    params.patientName || uiCtx.patientName || (isDemo ? "Кузнецов М.П." : null);
  const parsedTooth =
    typeof params.activeTooth === "number"
      ? params.activeTooth
      : typeof uiCtx.activeTooth === "number"
        ? uiCtx.activeTooth
        : isDemo
          ? 36
          : null;

  const noteParts: string[] = [];
  if (uiCtx.toothFormula && Object.keys(uiCtx.toothFormula).length > 0) {
    const entries = Object.entries(uiCtx.toothFormula)
      .slice(0, 12)
      .map(([tooth, st]) => `${tooth}:${st}`)
      .join(", ");
    noteParts.push(`Зубная формула: ${entries}`);
  }
  const emk = uiCtx.clinicalEmkContext ?? uiCtx.clinical043Context;
  if (emk?.complaints || emk?.diagnosis || emk?.treatmentPlan) {
    const emkSummary = [emk.complaints, emk.diagnosis, emk.treatmentPlan].filter(Boolean).join(" | ");
    if (emkSummary) noteParts.push(`Черновик карты: ${emkSummary.slice(0, 260)}`);
  }
  if (uiCtx.focusedEntity) {
    const focusParts = [
      `Фокус экрана (${uiCtx.focusedEntity.kind}): ${uiCtx.focusedEntity.label}`,
      uiCtx.focusedEntity.id ? `ID: ${uiCtx.focusedEntity.id}` : "",
      uiCtx.focusedEntity.summary ? uiCtx.focusedEntity.summary : "",
    ].filter(Boolean);
    noteParts.push(focusParts.join(" — ").slice(0, 320));
  }
  const activeVisit =
    params.activeVisitId ??
    uiCtx.activeVisitId ??
    (typeof uiCtx.additionalContext?.activeVisitId === "string"
      ? uiCtx.additionalContext.activeVisitId
      : null);

  return {
    patientId: resolvedPatientId,
    patientName: resolvedPatientName,
    ...(uiCtx.patientBirthDate ? { patientBirthDate: uiCtx.patientBirthDate } : {}),
    activeVisitId: activeVisit,
    activeTooth: parsedTooth,
    activeDoctor: uiCtx.activeDoctor,
    activeView: uiCtx.view,
    activeViewLabel: uiCtx.viewLabel,
    ...(uiCtx.userRole ? { userRole: uiCtx.userRole } : {}),
    ...(uiCtx.clinicMode ? { clinicMode: uiCtx.clinicMode } : {}),
    ...(uiCtx.isSoloDoctor !== undefined ? { isSoloDoctor: uiCtx.isSoloDoctor } : {}),
    ...(uiCtx.clinicTimezone ? { clinicTimezone: uiCtx.clinicTimezone } : {}),
    ...(uiCtx.todayDateKey ? { todayDateKey: uiCtx.todayDateKey } : {}),
    ...(uiCtx.todayScheduleSummary ? { todayScheduleSummary: uiCtx.todayScheduleSummary } : {}),
    ...(uiCtx.activeSurfaceSnapshot ? { activeSurfaceSnapshot: uiCtx.activeSurfaceSnapshot } : {}),
    ...(uiCtx.toothFormula ? { toothFormula: uiCtx.toothFormula } : {}),
    ...(uiCtx.diagnosesByTooth ? { diagnosesByTooth: uiCtx.diagnosesByTooth } : {}),
    ...(uiCtx.selectedTeeth?.length ? { selectedTeeth: uiCtx.selectedTeeth } : {}),
    ...(emk ? { clinicalEmkContext: emk } : {}),
    allergies: uiCtx.allergies,
    somaticHistory: uiCtx.allergies?.length ? `Аллергии: ${uiCtx.allergies.join(", ")}` : undefined,
    ...(uiCtx.focusedEntity ? { focusedEntity: uiCtx.focusedEntity } : {}),
    ...(uiCtx.additionalContext && Object.keys(uiCtx.additionalContext).length > 0
      ? { additionalContext: uiCtx.additionalContext }
      : {}),
    clinicalContextNote: noteParts.length > 0 ? noteParts.join("\n") : undefined,
  };
}

export async function executeCopilotStudioApiTool(params: {
  toolKey: string;
  payload: Record<string, unknown>;
  patientId?: string | null | undefined;
  activeThreadId: string;
  runtimeMode: string;
  addToolLog: (log: Omit<ToolExecutionLog, "id" | "timestamp">) => void;
}): Promise<void> {
  const { toolKey, payload, patientId, activeThreadId, runtimeMode, addToolLog } = params;
  const apiRuntimeMode: "desktop_native" | "android_capacitor" | "web_browser" =
    runtimeMode === "desktop_native"
      ? "desktop_native"
      : runtimeMode === "android_capacitor"
        ? "android_capacitor"
        : "web_browser";
  if (apiRuntimeMode !== "desktop_native" && DESKTOP_ONLY_TOOLS.has(toolKey)) {
    const msg = "Этот инструмент рабочей станции доступен только в десктопном приложении DENTE.";
    addToolLog({
      toolName: toolKey,
      category: "workstation",
      status: "rejected",
      args: payload,
      resultSummary: msg,
    });
    showToast(msg, "info");
    return;
  }
  const startTime = Date.now();
  try {
    const res = await fetch("/api/agent/action", {
      method: "POST",
      credentials: "include",
      headers: denteClinicalMutationHeaders({
        "Content-Type": "application/json",
        "Idempotency-Key": generateUuidV7(),
        "x-agent-runtime": apiRuntimeMode,
      }),
      body: JSON.stringify({
        toolName: toolKey,
        args: payload,
        patientId: patientId || undefined,
        sessionId: activeThreadId || undefined,
        runtimeMode: apiRuntimeMode,
      }),
    });
    let rawJson: unknown = {};
    try {
      rawJson = await res.json();
    } catch (parseErr) {
      clientLogger.warn("[copilotStudioHelpers] Invalid JSON response:", parseErr);
    }
    const unwrapped = isPlainRecord(rawJson) && "data" in rawJson ? rawJson.data : rawJson;
    const data = parseJsonResponse(unwrapped);
    const rootErrorCode =
      isPlainRecord(rawJson) && typeof rawJson.error === "string"
        ? rawJson.error
        : typeof data?.error === "string"
          ? data.error
          : "";
    const serverMessage =
      isPlainRecord(rawJson) && typeof rawJson.message === "string"
        ? rawJson.message
        : typeof data?.message === "string"
          ? data.message
          : "";
    const ok = res.ok && data.ok !== false;
    const resolve403Message = (code: string, msg: string): string => {
      switch (code.trim().toUpperCase()) {
        case "DESKTOP_DENIED":
          return "Доступно только в десктопном приложении DENTE";
        case "CONFIRMATION_REQUIRED":
          return "Требуется подтверждение врача в карточке действия";
        case "TAINT_LOCKED":
          return "Действие заблокировано после чтения внешних данных — подтвердите вручную";
        case "FORBIDDEN_ROLE":
          return "Недостаточно прав вашей роли для этого действия";
        default:
          return msg || "Недостаточно прав или действие запрещено в текущем режиме";
      }
    };
    const errDetail =
      res.status === 403
        ? resolve403Message(rootErrorCode, serverMessage)
        : serverMessage || rootErrorCode || res.statusText;
    addToolLog({
      toolName: toolKey,
      category: DESKTOP_ONLY_TOOLS.has(toolKey) ? "workstation" : "clinical",
      status: ok ? "success" : "rejected",
      durationMs: Date.now() - startTime,
      args: payload,
      resultSummary: ok ? `Выполнен инструмент ${toolKey}` : `Сбой ${toolKey}: ${errDetail}`,
    });
    showToast(
      ok ? "Действие выполнено" : `Не удалось выполнить: ${errDetail}`,
      ok ? "success" : "error",
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Ошибка сети";
    addToolLog({
      toolName: toolKey,
      category: "clinical",
      status: "rejected",
      durationMs: Date.now() - startTime,
      args: payload,
      resultSummary: `Сбой сети для ${toolKey}: ${msg}`,
    });
    showToast(`Ошибка сети при вызове инструмента: ${msg}`, "error");
  }
}
