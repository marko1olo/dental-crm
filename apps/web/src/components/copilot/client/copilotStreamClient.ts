/**
 * copilotStreamClient.ts — Canonical SSOT SSE Stream Client for DENTE Copilot ReAct.
 * Mandates: 8b (< 200 lines), 8bf (Single Door / SSOT Client), 8e (Autonomous ReAct), 8be (Zero any).
 */

import { isValidUuid } from "@dental/shared";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import type { CopilotFocusedEntity } from "../../../store/copilotStoreTypes";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
import { readEventStream } from "../useCopilotModules/copilotStreamReader";
import { clientLogger } from "../../../services/logging/clientLogger";

/**
 * Normalizes string to a clean lowercase UUID or undefined.
 */
export function toCleanUuid(val?: string | null | undefined): string | undefined {
  if (!val || typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return isValidUuid(trimmed) ? trimmed.toLowerCase() : undefined;
}

/**
 * Validates tooth number according to FDI standard (11-48, 51-85).
 */
export function toCleanToothNumber(val?: number | string | null | undefined): number | undefined {
  if (val === null || val === undefined) return undefined;
  const num = typeof val === "number" ? val : parseInt(String(val), 10);
  if (!Number.isFinite(num)) return undefined;
  if ((num >= 11 && num <= 48) || (num >= 51 && num <= 85)) {
    return num;
  }
  return undefined;
}

export type CopilotChatRole = "system" | "user" | "assistant" | "tool";

export interface CopilotChatMessageItem {
  role: CopilotChatRole;
  content: string | null;
  name?: string | undefined;
  tool_call_id?: string | undefined;
  tool_calls?: Array<Record<string, unknown>> | undefined;
}

export interface GranularCopilotPermissions {
  autoApproveFileReads?: boolean | undefined;
  autoApproveFileWrites?: boolean | undefined;
  autoApproveClinicalMutations?: boolean | undefined;
  autoApproveFinancialDrafts?: boolean | undefined;
  autoApproveExternalSoftware?: boolean | undefined;
}

export interface CopilotUiScreenPayload {
  view?: string | undefined;
  viewLabel?: string | undefined;
  userRole?: string | undefined;
  clinicMode?: string | undefined;
  isSoloDoctor?: boolean | undefined;
  clinicTimezone?: string | undefined;
  todayDateKey?: string | undefined;
  patientBirthDate?: string | undefined;
  activeDoctor?: string | undefined;
  todayScheduleSummary?: string | undefined;
  activeSurfaceSnapshot?: {
    studioKind?: string | undefined;
    subTab?: string | undefined;
    entityId?: string | undefined;
    entityType?: string | undefined;
    periodFilter?: string | undefined;
    activeShiftId?: string | undefined;
    activeStudyUid?: string | undefined;
    lastUiError?: string | undefined;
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
  focusedEntity?: CopilotFocusedEntity | null | undefined;
  additionalContext?: Record<string, unknown> | undefined;
}

export interface StreamCopilotChatOptions {
  apiBaseUrl?: string | undefined;
  endpoint?: string | undefined;
  messages?: CopilotChatMessageItem[] | undefined;
  message?: string | undefined;
  patientId?: string | null | undefined;
  activeVisitId?: string | null | undefined;
  visitId?: string | null | undefined;
  sessionId?: string | undefined;
  conversationId?: string | undefined;
  activeTooth?: number | null | undefined;
  tooth?: number | null | undefined;
  toothNumber?: number | null | undefined;
  runtimeMode?: "web_browser" | "desktop_native" | "android_capacitor" | "chairside_tablet" | "mobile_tablet" | undefined;
  interactionMode?: "agent" | "chat" | undefined;
  trustLevel?: "confirm_all" | "balanced" | "autonomous" | undefined;
  maskPhiData?: boolean | undefined;
  speedMode?: "turbo" | "deep_reasoning" | undefined;
  doctorSpecialization?: string | undefined;
  customInstructions?: string | undefined;
  memoryFacts?: string[] | undefined;
  granularPermissions?: GranularCopilotPermissions | undefined;
  temperature?: number | undefined;
  contextLimitTokens?: number | undefined;
  forceCompact?: boolean | undefined;
  showTypingAnimation?: boolean | undefined;
  localDropzonePath?: string | undefined;
  uiContext?: CopilotUiScreenPayload | undefined;
  patientAllergies?: readonly string[] | string[] | undefined;
  allergies?: readonly string[] | string[] | undefined;
  somaticHistory?: string | readonly string[] | string[] | undefined;
  modelRoutingMode?: "server_managed" | "custom_byok" | undefined;
  byokProvider?: string | undefined;
  byokApiKey?: string | undefined;
  byokModel?: string | undefined;
  byokBaseUrl?: string | undefined;
  headers?: Record<string, string> | undefined;
  signal?: AbortSignal | undefined;
  rawBody?: Record<string, unknown> | undefined;
  onEvent: (event: string, data: Record<string, unknown>) => void;
}

export interface CopilotStreamResult {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly error?: string | undefined;
}

/**
 * Canonical Single Door execution method for streaming ReAct Copilot interactions.
 */
export async function streamCopilotChat(
  options: StreamCopilotChatOptions,
): Promise<CopilotStreamResult> {
  const raw = options.rawBody || {};
  const resolvedRuntimeMode =
    options.runtimeMode ?? (typeof raw.runtimeMode === "string" ? raw.runtimeMode : undefined) ?? "web_browser";

  const requestHeaders: Record<string, string> = denteClinicalMutationHeaders({
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    "Idempotency-Key": generateUuidV7(),
    "x-agent-runtime": resolvedRuntimeMode,
    ...(options.headers || {}),
  });

  // 1. Resolve normalized UUIDs
  const patientId = toCleanUuid(
    options.patientId ?? (typeof raw.patientId === "string" ? raw.patientId : undefined),
  );
  const activeVisitId = toCleanUuid(
    options.activeVisitId ??
      options.visitId ??
      (typeof raw.activeVisitId === "string" ? raw.activeVisitId : undefined) ??
      (typeof raw.visitId === "string" ? raw.visitId : undefined),
  );
  const sessionId = toCleanUuid(
    options.sessionId ??
      options.conversationId ??
      (typeof raw.sessionId === "string" ? raw.sessionId : undefined) ??
      (typeof raw.conversationId === "string" ? raw.conversationId : undefined),
  );

  // 2. Resolve normalized tooth number (FDI 11..85)
  const activeTooth = toCleanToothNumber(
    options.activeTooth ??
      options.tooth ??
      options.toothNumber ??
      (typeof raw.activeTooth === "number" || typeof raw.activeTooth === "string" ? raw.activeTooth : undefined) ??
      (typeof raw.toothNumber === "number" || typeof raw.toothNumber === "string" ? raw.toothNumber : undefined),
  );

  // 3. Resolve messages array
  const isChatMessageItem = (item: unknown): item is CopilotChatMessageItem =>
    typeof item === "object" &&
    item !== null &&
    !Array.isArray(item) &&
    "role" in item &&
    (item.role === "system" || item.role === "user" || item.role === "assistant" || item.role === "tool") &&
    "content" in item &&
    (typeof item.content === "string" || item.content === null);

  let messages: CopilotChatMessageItem[] = [];
  if (options.messages && options.messages.length > 0) {
    messages = options.messages;
  } else if (Array.isArray(raw.messages) && raw.messages.length > 0) {
    messages = raw.messages.filter(isChatMessageItem);
  } else if (typeof options.message === "string" && options.message.trim().length > 0) {
    messages = [{ role: "user", content: options.message.trim() }];
  } else if (typeof raw.message === "string" && raw.message.trim().length > 0) {
    messages = [{ role: "user", content: raw.message.trim() }];
  } else {
    messages = [{ role: "user", content: "" }];
  }

  // 4. Resolve clinical safety metadata
  const allergiesList =
    options.patientAllergies ??
    options.allergies ??
    (Array.isArray(raw.patientAllergies) ? (raw.patientAllergies as string[]) : undefined) ??
    (Array.isArray(raw.allergies) ? (raw.allergies as string[]) : undefined);

	const rawUiContext = options.uiContext;
	const cleanUiContext = rawUiContext
		? (() => {
				const { focusedEntity, additionalContext, ...restUi } = rawUiContext;
				return {
					...restUi,
					...(focusedEntity
						? {
								focusedEntity: {
									kind: focusedEntity.kind,
									label: focusedEntity.label,
									...(focusedEntity.id !== undefined ? { id: focusedEntity.id } : {}),
									...(focusedEntity.summary !== undefined
										? { summary: focusedEntity.summary }
										: {}),
								},
							}
						: {}),
					...(additionalContext && Object.keys(additionalContext).length > 0
						? { additionalContext }
						: {}),
				};
			})()
		: undefined;

	const payload: Record<string, unknown> = {
    ...raw,
    messages,
    patientId,
    activeVisitId,
    sessionId,
    activeTooth,
    stream: true,
    runtimeMode: resolvedRuntimeMode,
    interactionMode: options.interactionMode ?? (raw.interactionMode as string | undefined) ?? "agent",
    trustLevel: options.trustLevel ?? (raw.trustLevel as string | undefined) ?? "balanced",
    maskPhiData: options.maskPhiData ?? (raw.maskPhiData as boolean | undefined) ?? false,
    speedMode: options.speedMode ?? (raw.speedMode as string | undefined),
    doctorSpecialization: options.doctorSpecialization ?? (raw.doctorSpecialization as string | undefined),
    customInstructions: options.customInstructions ?? (raw.customInstructions as string | undefined),
    memoryFacts: options.memoryFacts ?? (raw.memoryFacts as string[] | undefined),
    granularPermissions: options.granularPermissions ?? (raw.granularPermissions as Record<string, boolean> | undefined),
    temperature: options.temperature ?? (raw.temperature as number | undefined),
    contextLimitTokens: options.contextLimitTokens ?? (raw.contextLimitTokens as number | undefined),
    ...(options.forceCompact !== undefined
      ? { forceCompact: options.forceCompact }
      : typeof raw.forceCompact === "boolean"
        ? { forceCompact: raw.forceCompact }
        : {}),
    showTypingAnimation: options.showTypingAnimation ?? (raw.showTypingAnimation as boolean | undefined),
    localDropzonePath: options.localDropzonePath ?? (raw.localDropzonePath as string | undefined),
    ...(cleanUiContext ? { uiContext: cleanUiContext } : {}),
    patientAllergies: allergiesList && allergiesList.length > 0 ? [...allergiesList] : undefined,
    allergies: allergiesList && allergiesList.length > 0 ? [...allergiesList] : undefined,
    somaticHistory: options.somaticHistory ?? (raw.somaticHistory as string | string[] | undefined),
    modelRoutingMode: options.modelRoutingMode ?? (raw.modelRoutingMode as string | undefined),
    byokProvider: options.byokProvider ?? (raw.byokProvider as string | undefined),
    byokApiKey: options.byokApiKey ?? (raw.byokApiKey as string | undefined),
    byokModel: options.byokModel ?? (raw.byokModel as string | undefined),
    byokBaseUrl: options.byokBaseUrl ?? (raw.byokBaseUrl as string | undefined),
  };

  const targetPath = options.endpoint || "/api/agent/chat";
  const url = resolveApiUrl(targetPath, options.apiBaseUrl);

  const fetchInit: RequestInit = {
    method: "POST",
    credentials: "include",
    headers: requestHeaders,
    body: JSON.stringify(payload),
    ...(options.signal ? { signal: options.signal } : {}),
  };

  const response = await fetch(url, fetchInit);

  if (!response.ok || !response.body) {
    let serverDetail = "";
    try {
      const contentType = response.headers?.get("content-type") ?? "";
      const bodyText = await response.text();
      if (bodyText.trim()) {
        if (contentType.includes("json") || bodyText.trim().startsWith("{")) {
          const parsedErr: unknown = JSON.parse(bodyText);
          if (typeof parsedErr === "object" && parsedErr !== null && !Array.isArray(parsedErr)) {
            const detail = Reflect.get(parsedErr, "detail");
            const message = Reflect.get(parsedErr, "message");
            const error = Reflect.get(parsedErr, "error");
            const nestedData = Reflect.get(parsedErr, "data");
            const nestedMsg =
              typeof nestedData === "object" && nestedData !== null && !Array.isArray(nestedData)
                ? Reflect.get(nestedData, "message")
                : undefined;
            for (const candidate of [detail, message, nestedMsg, error]) {
              if (typeof candidate === "string" && candidate.trim()) {
                serverDetail = candidate.trim();
                break;
              }
            }
          }
        } else {
          serverDetail = bodyText.trim().slice(0, 300);
        }
      }
    } catch (parseErr: unknown) {
      clientLogger.debug("[copilotStreamClient] Failed to parse HTTP error body:", parseErr);
      serverDetail = "";
    }
    const fallbackStatus = response.statusText
      ? `HTTP ${response.status}: ${response.statusText}`
      : `HTTP ${response.status}`;
    return {
      ok: false,
      status: response.status,
      statusText: response.statusText,
      error: serverDetail || fallbackStatus,
    };
  }

  await readEventStream(response.body, options.onEvent, options.signal);

  return {
    ok: true,
    status: response.status,
    statusText: response.statusText,
  };
}
