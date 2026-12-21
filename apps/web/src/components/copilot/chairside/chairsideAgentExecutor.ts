/**
 * chairsideAgentExecutor.ts — Autonomous AI Copilot Request Handler & Speech Parser.
 *
 * Compliance:
 * - Mandate 8b: Decomposed module <= 150 lines (Sweet Spot 200-300 lines overall).
 * - Mandate 8e: Doctor & Staff Autonomy (zero blocking gates, reversible actions).
 * - TABOO OF THE CREATOR: Strictly preserve anesthesia dosage and pediatric teeth logic.
 */

import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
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
import { parseAgentApiResponse } from "./executor/agentApiResponseParser";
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
  if (clinicToken) {
    headers["x-dente-clinic-token"] = clinicToken;
  }
  if (staffToken) {
    headers["x-dente-staff-token"] = staffToken;
  }

  const copilotSettings = useCopilotStore.getState().settings;
  const currentTrust = copilotSettings.trustLevel;
  const maskPhiData = copilotSettings.maskPhiData ?? true;
  const activeMode: "confirm_all" | "balanced" | "autonomous" =
    currentTrust === "confirm_all"
      ? "confirm_all"
      : currentTrust === "autonomous"
      ? "autonomous"
      : "balanced";

  // 1. Canonical ReAct SSE streaming via /api/agent/chat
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
    if (matchedProtocol) sseResult.matchedProtocol = matchedProtocol;
    return sseResult;
  }

  // 2. Secondary fallback via canonical Fastify copilot agent route (POST /api/agent/chat)
  try {
    const chatPayload = {
      message: text,
      messages: [{ role: "user" as const, content: text }],
      ...(patientId?.trim() ? { patientId: patientId.trim() } : {}),
      ...(visitId ? { activeVisitId: visitId } : {}),
      ...(effectiveTooth !== undefined ? { activeTooth: effectiveTooth } : {}),
      ...(patientAllergies && patientAllergies.length > 0 ? { allergies: [...patientAllergies] } : {}),
      ...(patientSomaticHistory ? { somaticHistory: patientSomaticHistory } : {}),
      stream: false,
      maskPhiData,
      trustLevel: activeMode,
    };

    const response = await fetch(resolveApiUrl("/api/agent/chat"), {
      method: "POST",
      credentials: "include",
      headers: {
        ...headers,
        "Idempotency-Key": generateUuidV7(),
      },
      body: JSON.stringify(chatPayload),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const json = await response.json();
    const data = json?.data || json;

    if (data) {
      const normalizedData = {
        ...data,
        verdict: data.verdict || data.text || undefined,
        actions: Array.isArray(data.actions) ? data.actions : [],
      };
      if (Array.isArray(data.toolCalls)) {
        for (const tc of data.toolCalls) {
          const name = tc.name || tc.tool;
          const res = tc.result;
          if (name === "update_tooth_status" && res) {
            normalizedData.actions.push({
              type: "apply_tooth_status",
              payload: {
                tooth: res.tooth || effectiveTooth,
                statusCode: res.status,
                newStatus: res.statusLabel,
                surfaces: res.surfaces,
              },
            });
          } else if ((name === "generate_clinical_protocol_entry" || name === "generate_clinical_protocol") && res) {
            normalizedData.actions.push({
              type: "apply_soap_diary",
              payload: {
                complaint: res.complaints || res.complaint,
                anamnesis: res.anamnesis,
                objectiveStatus: res.statusLocalis || res.objectiveStatus,
                diagnosis: res.diagnosisMkb || res.diagnosis,
                treatmentPlan: res.treatmentProtocol || res.treatmentPlan,
                recommendations: res.recommendations,
              },
            });
          } else if (name === "calculate_anesthesia" && res) {
            normalizedData.actions.push({
              type: "apply_anesthetic_dosage",
              payload: {
                drugName: res.drugName,
                carpulesCount: res.carpulesCount,
                patientWeightKg: res.patientWeightKg,
                maxCarpules: res.maxCarpules,
                epinephrineMcg: res.epinephrineMcg,
                isCardiovascularRisk: res.isCardiovascularRisk,
                notes: res.warning,
              },
            });
          }
        }
      }
      const parsed = parseAgentApiResponse(normalizedData, effectiveTooth || null, matchedProtocol);
      if (
        normalizedData.verdict &&
        (normalizedData.verdict.includes("[ШЛЮЗ ИИ ВРЕМЕННО НЕДОСТУПЕН]") ||
          normalizedData.verdict.includes("[СУВЕРЕННЫЙ EBM КЛИНИЧЕСКИЙ ДВИЖОК DENTE"))
      ) {
        parsed.isLocalFallback = true;
        parsed.fallbackMessage = "⚠️ Автономный режим: используется локальный клинический словарь (без ИИ)";
      }
      return parsed;
    }
  } catch (err) {
    clientLogger.warn("[ChairsideCopilotHUD] API call failed, analyzing with local clinical speech parser and 1,142 catalog:", err);
  }

  // Local fallback parsing (Mandate 8a / T.A.R.S. 100% honesty: explicit offline badge)
  const voiceResult = tryParseVoiceFallback(text, effectiveTooth || null, catalogMatch, matchedProtocol);
  if (voiceResult) {
    voiceResult.isLocalFallback = true;
    voiceResult.fallbackMessage = "⚠️ Автономный режим: используется локальный клинический словарь (без ИИ)";
    return voiceResult;
  }

  // Fallback to presets (Mandate 8a / T.A.R.S. 100% honesty: explicit offline badge)
  const presetResult = matchPresetFallback(text, effectiveTooth || null, matchedProtocol);
  presetResult.isLocalFallback = true;
  presetResult.fallbackMessage = "⚠️ Автономный режим: используется локальный клинический словарь (без ИИ)";
  return presetResult;
}
