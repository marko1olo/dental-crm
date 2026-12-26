/**
 * chairsideAgentExecutor.ts — Autonomous AI Copilot Request Handler & Speech Parser.
 *
 * Compliance:
 * - Mandate 8b: Decomposed module <= 150 lines (Sweet Spot 200-300 lines overall).
 * - Mandate 8e: Doctor & Staff Autonomy (zero blocking gates, reversible actions).
 * - Mandate 8y: Zero anesthesia toxicity calculators; preserve pediatric deciduous teeth (51-85).
 */

import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { useCopilotStore } from "../../../store/copilotStore";
import { clientLogger } from "../../../services/logging/clientLogger";
import { findBestClinicalProtocolAsync } from "../../visit/clinicalCatalog/clinicalProtocolsCatalog";
import type {
  ChairsideThoughtStep,
  ChairsideToothProposal,
  ChairsideServiceProposal,
  ChairsideSoapProposal,
  ChairsideAnestheticProposal,
  ChairsideConsentProposal,
  ChairsideSafetyAlert,
  MatchedProtocolInfo,
} from "./chairsideTypes";
import { tryParseVoiceFallback } from "./executor/agentVoiceFallbackParser";
import { matchPresetFallback } from "./executor/agentPresetFallbackParser";
import { requestAgentSseStream } from "./executor/agentSseChatClient";

export interface ExecuteCopilotAgentParams {
  promptText: string;
  activeTooth?: number | null | undefined;
  patientId?: string | undefined;
  visitId?: string | undefined;
  chairId?: string | undefined;
  patientAllergies?: readonly string[] | string[] | undefined;
  patientSomaticHistory?: string | readonly string[] | string[] | undefined;
  onThoughtChunk?: ((chunk: string) => void) | undefined;
}

export interface CopilotExecutionResult {
  thoughts?: ChairsideThoughtStep[];
  verdict?: string;
  safetyAlert?: ChairsideSafetyAlert | null;
  toothProposal?: ChairsideToothProposal | null;
  servicesProposal?: ChairsideServiceProposal[] | null;
  soapProposal?: ChairsideSoapProposal | null;
  anestheticProposal?: ChairsideAnestheticProposal | null;
  consentProposal?: ChairsideConsentProposal | null;
  matchedProtocol?: MatchedProtocolInfo | null;
  activePresetIndex?: number;
  toastMessage?: { text: string; type: "info" | "success" | "warning" };
  isLocalFallback?: boolean;
  fallbackMessage?: string;
  isError?: boolean | undefined;
  errorStatus?: number | undefined;
}

export async function executeCopilotAgentRequest(
  params: ExecuteCopilotAgentParams
): Promise<CopilotExecutionResult> {
  const {
    promptText,
    activeTooth,
    patientId,
    visitId,
    patientAllergies = [],
    patientSomaticHistory,
  } = params;

  const text = promptText.trim();
  const effectiveTooth = typeof activeTooth === "number" ? activeTooth : undefined;
  let catalogMatch: Awaited<ReturnType<typeof findBestClinicalProtocolAsync>> | null = null;
  try {
    catalogMatch = await findBestClinicalProtocolAsync(text, effectiveTooth);
  } catch (err) {
    clientLogger.warn("[ChairsideCopilotHUD] Failed to load clinical protocols catalog:", err);
  }

  let matchedProtocol: MatchedProtocolInfo | null = null;
  if (catalogMatch) {
    matchedProtocol = {
      procedureName: catalogMatch.procedureName,
      categoryKey: catalogMatch.categoryKey,
      tooth: catalogMatch.tooth,
      ...(catalogMatch.matchedIcd10 ? { matchedIcd10: catalogMatch.matchedIcd10 } : {}),
    };
  }

  const staffToken = readDenteStaffToken();
  const clinicToken = readDenteClinicToken();
  const authToken = staffToken || clinicToken;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }

  const copilotSettings = useCopilotStore.getState().settings;
  const currentTrust = copilotSettings.trustLevel;
  const maskPhiData = copilotSettings.maskPhiData ?? false;
  const activeMode: "confirm_all" | "balanced" | "autonomous" =
    currentTrust === "confirm_all"
      ? "confirm_all"
      : currentTrust === "autonomous"
      ? "autonomous"
      : "balanced";

  // 1. Single-door ReAct SSE streaming via copilotStreamClient (POST /api/agent/chat)
  const sseResult = await requestAgentSseStream({
    promptText: text,
    activeTooth: effectiveTooth,
    patientId: patientId?.trim() || undefined,
    visitId,
    headers,
    trustLevel: activeMode,
    maskPhiData,
    patientAllergies,
    somaticHistory: patientSomaticHistory,
    onThoughtChunk: params.onThoughtChunk,
  });
  if (sseResult) {
    if (matchedProtocol && !sseResult.isError) sseResult.matchedProtocol = matchedProtocol;
    return sseResult;
  }

  // Local preset/voice fallback is restricted strictly to Demo Showcase Mode (Mandate 8z)
  if (!isDemoShowcaseMode()) {
    const emptyMessage = "Ассистент не вернул ответ. Повторите запрос или заполните запись вручную. Данные карты не изменены.";
    return {
      isError: true,
      verdict: emptyMessage,
      toastMessage: { text: emptyMessage, type: "warning" },
    };
  }

  // Demo-only local fallback parsing (explicit offline badge)
  const voiceResult = tryParseVoiceFallback(text, effectiveTooth || null, catalogMatch, matchedProtocol);
  if (voiceResult) {
    voiceResult.isLocalFallback = true;
    voiceResult.fallbackMessage = "Автономный режим: используется локальный клинический словарь (без ИИ)";
    return voiceResult;
  }

  const presetResult = matchPresetFallback(text, effectiveTooth || null, matchedProtocol);
  presetResult.isLocalFallback = true;
  presetResult.fallbackMessage = "Автономный режим: используется локальный клинический словарь (без ИИ)";
  return presetResult;
}
