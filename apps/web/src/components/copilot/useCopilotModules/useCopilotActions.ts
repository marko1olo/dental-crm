import { useCallback, useRef } from "react";
import { isValidUuid as isPgUuid } from "@dental/shared";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { denteQueryClient } from "../../../lib/queryClient";
import { invalidateClinicDomainQueries } from "../../../lib/query/clinicQueryKeys";
import { useVisitStore } from "../../../store/visitStore";
import { useAppStore } from "../../../store/appStore";
import { useCopilotStore } from "../../../store/copilotStore";
import { toCleanToothNumber, toCleanUuid } from "../client/copilotStreamClient";
import { getCurrentCopilotUiContext } from "../contextSync/contextStoreReader";
import { executeCopilotToolSideEffects } from "../copilotUiActionExecutor";
import { resolveToolHumanLabel } from "../copilotToolHumanLabels";
import type {
	ConfirmUiMessage,
	CopilotNudge,
	CopilotPhase,
	CopilotUiMessage,
	Form043Note,
	PendingConfirmation,
	ProactiveAlertCardData,
	TextUiMessage,
	WhatsAppApprovalCard,
} from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

function toPlainRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

function readOptionalString(record: Record<string, unknown> | null, key: string): string | undefined {
	if (!record) return undefined;
	const val = record[key];
	return typeof val === "string" ? val : undefined;
}

function parseForm043Note(raw: unknown): Form043Note | undefined {
	const rec = toPlainRecord(raw);
	if (!rec) return undefined;
	const rawTooth = rec.tooth;
	const tooth = typeof rawTooth === "number" || typeof rawTooth === "string" ? rawTooth : undefined;
	return {
		...(tooth !== undefined ? { tooth } : {}),
		diagnosis: readOptionalString(rec, "diagnosis"),
		complaint: readOptionalString(rec, "complaint"),
		anamnesis: readOptionalString(rec, "anamnesis"),
		objectiveStatus: readOptionalString(rec, "objectiveStatus"),
		treatmentPlan: readOptionalString(rec, "treatmentPlan"),
	};
}

function parseNudgeItem(raw: unknown): CopilotNudge | null {
	const rec = toPlainRecord(raw);
	if (!rec) return null;
	const id = readOptionalString(rec, "id");
	const kind = readOptionalString(rec, "kind");
	if (!id || !kind) return null;
	const createdAt = readOptionalString(rec, "created_at") ?? new Date().toISOString();
	const rawPriority = rec.priority;
	const priority =
		rawPriority === "low" || rawPriority === "medium" || rawPriority === "high"
			? rawPriority
			: undefined;
	const payload = toPlainRecord(rec.payload) ?? undefined;
	return {
		id,
		kind,
		created_at: createdAt,
		text: readOptionalString(rec, "text"),
		title: readOptionalString(rec, "title"),
		priority,
		payload,
		expires_at: readOptionalString(rec, "expires_at"),
	};
}

function extractNudgesList(unwrappedData: unknown, rootRec: Record<string, unknown> | null): CopilotNudge[] {
	let candidates: unknown[] = [];
	if (Array.isArray(unwrappedData)) {
		candidates = unwrappedData;
	} else {
		const unwrappedRec = toPlainRecord(unwrappedData);
		if (unwrappedRec && Array.isArray(unwrappedRec.nudges)) {
			candidates = unwrappedRec.nudges;
		} else if (rootRec && Array.isArray(rootRec.nudges)) {
			candidates = rootRec.nudges;
		}
	}
	const out: CopilotNudge[] = [];
	for (const item of candidates) {
		const parsed = parseNudgeItem(item);
		if (parsed) out.push(parsed);
	}
	return out;
}

interface UseCopilotActionsParams {
	apiBaseUrl: string;
	busy: boolean;
	setBusy: (busy: boolean) => void;
	conversationId: string | null;
	setConversationId: (id: string | null) => void;
	messages: CopilotUiMessage[];
	setMessages: React.Dispatch<React.SetStateAction<CopilotUiMessage[]>>;
	pending: PendingConfirmation | null;
	setPending: (pending: PendingConfirmation | null) => void;
	setPhase: (phase: CopilotPhase) => void;
	streamRequest: (pathStr: string, body: unknown) => Promise<void>;
	abortControllerRef: React.RefObject<AbortController | null>;
	resetState: () => void;
	setNudges: React.Dispatch<React.SetStateAction<CopilotNudge[]>>;
	setProactiveAlerts: React.Dispatch<
		React.SetStateAction<ProactiveAlertCardData[]>
	>;
	setWhatsappHitLCards: React.Dispatch<
		React.SetStateAction<WhatsAppApprovalCard[]>
	>;
}

export interface ExecuteCopilotConfirmationOptions {
	callId: string;
	decision: "confirm" | "reject";
	actionName: string;
	actionArgs?: Record<string, unknown> | undefined;
	modifiedArgs?: Record<string, unknown> | undefined;
	reason?: string | undefined;
	apiBaseUrl?: string | undefined;
	sessionId?: string | undefined;
	patientId?: string | undefined;
	runtimeMode?: string | undefined;
}

export interface CopilotConfirmationResult {
	ok: boolean;
	status?: number | undefined;
	error?: string | undefined;
	result?: unknown | undefined;
	undoBatchId?: string | undefined;
}

export async function executeCopilotConfirmationWithResult({
	callId,
	decision,
	actionName,
	actionArgs = {},
	modifiedArgs,
	reason,
	apiBaseUrl = "",
	sessionId,
	patientId,
	runtimeMode = "web_browser",
}: ExecuteCopilotConfirmationOptions): Promise<CopilotConfirmationResult> {
	const finalArgs = {
		...actionArgs,
		...(modifiedArgs || {}),
	};
	const baseUrl = apiBaseUrl.replace(/\/$/, "");

	try {
		const res = await fetch(`${baseUrl}/api/agent/confirm`, {
			method: "POST",
			credentials: "include",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"x-agent-runtime": runtimeMode,
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				callId,
				toolName: actionName,
				args: finalArgs,
				decision,
				confirmed: decision === "confirm",
				reason,
				patientId: patientId || undefined,
				sessionId: sessionId || undefined,
				runtimeMode,
			}),
		});
		let json: Record<string, unknown> = {};
		try {
			const rawJson: unknown = await res.json();
			json = toPlainRecord(rawJson) ?? {};
		} catch (parseErr) {
			clientLogger.warn("[useCopilotActions] Invalid JSON response from /api/agent/confirm:", parseErr);
		}
		const payload = toPlainRecord(json.data) ?? json;
		const ok = res.ok && json.ok !== false && payload.ok !== false;
		if (ok) {
			// Reactive cache invalidation via canonical clinicQueryKeys (Мандат 8d/8zq, RT-R2-06)
			invalidateClinicDomainQueries(
				denteQueryClient,
				[
					"visits",
					"appointments",
					"patients",
					"odontogram",
					"treatment-plans",
					"clinicalNotes",
					"invoices",
					"warehouse",
					"tasks",
					"labOrders",
					"pricelist",
					"payroll",
				],
				patientId,
			);

			const resultPayload = payload.result ?? json.result ?? payload;
			const undoBatchId =
				typeof json.undoBatchId === "string" && json.undoBatchId.trim().length > 0
					? json.undoBatchId.trim()
					: typeof payload.undoBatchId === "string" && payload.undoBatchId.trim().length > 0
						? payload.undoBatchId.trim()
						: undefined;
			if (typeof window !== "undefined") {
				emitClinicEvent("copilot:agent-action-confirmed", {
							callId,
							actionName,
							decision,
							result: resultPayload,
						});
			}
			return {
				ok: true,
				status: res.status,
				result: resultPayload,
				...(undoBatchId ? { undoBatchId } : {}),
			};
		}
		const errText =
			(typeof json.message === "string" && json.message) ||
			(typeof json.error === "string" && json.error) ||
			(typeof payload.error === "string" && payload.error) ||
			res.statusText ||
			`HTTP ${res.status}`;
		return { ok: false, status: res.status, error: errText };
	} catch (apiErr) {
		const message = apiErr instanceof Error ? apiErr.message : "Ошибка сети при подтверждении действия";
		clientLogger.warn("[executeCopilotConfirmation] Fastify confirm failed:", apiErr);
		return { ok: false, error: message };
	}
}

export async function executeCopilotConfirmation(
	options: ExecuteCopilotConfirmationOptions,
): Promise<boolean> {
	const result = await executeCopilotConfirmationWithResult(options);
	return result.ok;
}

export function pickAgentChatUiContextPayload(
	uiContext: ReturnType<typeof getCurrentCopilotUiContext>,
) {
	return {
		view: uiContext.view,
		viewLabel: uiContext.viewLabel,
		...(uiContext.userRole ? { userRole: uiContext.userRole } : {}),
		...(uiContext.clinicMode ? { clinicMode: uiContext.clinicMode } : {}),
		...(uiContext.isSoloDoctor !== undefined ? { isSoloDoctor: uiContext.isSoloDoctor } : {}),
		...(uiContext.clinicTimezone ? { clinicTimezone: uiContext.clinicTimezone } : {}),
		...(uiContext.todayDateKey ? { todayDateKey: uiContext.todayDateKey } : {}),
		...(uiContext.patientBirthDate ? { patientBirthDate: uiContext.patientBirthDate } : {}),
		...(uiContext.activeDoctor ? { activeDoctor: uiContext.activeDoctor } : {}),
		...(uiContext.todayScheduleSummary ? { todayScheduleSummary: uiContext.todayScheduleSummary } : {}),
		...(uiContext.activeSurfaceSnapshot ? { activeSurfaceSnapshot: uiContext.activeSurfaceSnapshot } : {}),
		...(uiContext.toothFormula ? { toothFormula: uiContext.toothFormula } : {}),
		...(uiContext.diagnosesByTooth ? { diagnosesByTooth: uiContext.diagnosesByTooth } : {}),
		...(uiContext.selectedTeeth?.length ? { selectedTeeth: uiContext.selectedTeeth } : {}),
		...(uiContext.clinicalEmkContext ? { clinicalEmkContext: uiContext.clinicalEmkContext } : {}),
		...(uiContext.focusedEntity ? { focusedEntity: uiContext.focusedEntity } : {}),
		...(uiContext.additionalContext && Object.keys(uiContext.additionalContext).length > 0
			? { additionalContext: uiContext.additionalContext }
			: {}),
	};
}

function buildFullAgentUiContextPayload(uiContext: ReturnType<typeof getCurrentCopilotUiContext>) {
	return pickAgentChatUiContextPayload(uiContext);
}

function buildByokSettingsPayload(settings: ReturnType<typeof useCopilotStore.getState>["settings"]) {
	return {
		modelRoutingMode: settings.modelRoutingMode,
		byokProvider: settings.byokProvider,
		byokApiKey: settings.byokApiKey,
		byokModel: settings.byokModel,
		...(settings.byokBaseUrl ? { byokBaseUrl: settings.byokBaseUrl } : {}),
		speedMode: settings.speedMode,
		maskPhiData: settings.maskPhiData ?? false,
	};
}

function buildAgentPreferencesPayload(
	copilotState: ReturnType<typeof useCopilotStore.getState>,
	uiContext: ReturnType<typeof getCurrentCopilotUiContext>,
	resolvedTooth: number | undefined,
) {
	const settings = copilotState.settings;
	const currentTrust = settings.trustLevel;
	const normalizedTrust: "confirm_all" | "balanced" | "autonomous" =
		currentTrust === "confirm_all"
			? "confirm_all"
			: currentTrust === "autonomous"
				? "autonomous"
				: "balanced";
	return {
		...(resolvedTooth !== undefined ? { activeTooth: resolvedTooth } : {}),
		...(uiContext.allergies && uiContext.allergies.length > 0
			? { patientAllergies: [...uiContext.allergies] }
			: {}),
		...(settings.customDoctorInstructions
			? { customInstructions: settings.customDoctorInstructions }
			: {}),
		...(copilotState.memoryFacts.length > 0
			? { memoryFacts: copilotState.memoryFacts.map((m) => m.fact) }
			: {}),
		...(settings.clinicalSpecialization
			? { doctorSpecialization: settings.clinicalSpecialization }
			: {}),
		...(settings.granularPermissions
			? { granularPermissions: settings.granularPermissions }
			: {}),
		...(settings.temperature !== undefined
			? { temperature: settings.temperature }
			: {}),
		...(settings.contextLimitTokens !== undefined
			? { contextLimitTokens: settings.contextLimitTokens }
			: {}),
		...(settings.showTypingAnimation !== undefined
			? { showTypingAnimation: settings.showTypingAnimation }
			: {}),
		...(settings.localDropzonePath
			? { localDropzonePath: settings.localDropzonePath }
			: {}),
		...buildByokSettingsPayload(settings),
		trustLevel: normalizedTrust,
	};
}

export function useCopilotActions({
	apiBaseUrl,
	busy,
	setBusy,
	conversationId,
	setConversationId,
	messages,
	setMessages,
	pending,
	setPending,
	setPhase,
	streamRequest,
	abortControllerRef,
	resetState,
	setNudges,
	setProactiveAlerts,
	setWhatsappHitLCards,
}: UseCopilotActionsParams) {
	const autoResumeCountRef = useRef<number>(0);

	const send = useCallback(
		async (text: string) => {
			if (!text.trim() || busy) return;
			autoResumeCountRef.current = 0;
			const userMsg: TextUiMessage = { kind: "text", role: "user", text };
			setMessages((prev) => [...prev, userMsg]);
			setBusy(true);
			setPhase("working");

			const isValidUuid =
				typeof conversationId === "string" &&
				conversationId.trim() === conversationId &&
				isPgUuid(conversationId);
			const sessId = isValidUuid ? conversationId : generateUuidV7();
			if (!isValidUuid) setConversationId(sessId);

			const copilotState = useCopilotStore.getState();
			const settings = copilotState.settings;
			const uiContext = getCurrentCopilotUiContext();
			const appState = useAppStore.getState();
			const resolvedPatientId = toCleanUuid(uiContext.patientId ?? appState.activePatientId);
			const resolvedVisitId = toCleanUuid(uiContext.activeVisitId ?? appState.dashboard?.activeVisit?.id);
			const resolvedTooth = toCleanToothNumber(uiContext.activeTooth ?? appState.activeTooth);

			await streamRequest("/api/agent/chat", {
				conversationId: sessId,
				sessionId: sessId,
				message: text,
				messages: [{ role: "user", content: text }],
				...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
				...(resolvedVisitId ? { activeVisitId: resolvedVisitId } : {}),
				uiContext: buildFullAgentUiContextPayload(uiContext),
				stream: true,
				...buildAgentPreferencesPayload(copilotState, uiContext, resolvedTooth),
				runtimeMode: settings.runtimeMode,
				interactionMode: settings.interactionMode ?? "agent",
			});
			setBusy(false);
			setPhase(null);
		},
		[
			busy,
			conversationId,
			setConversationId,
			setMessages,
			setBusy,
			setPhase,
			streamRequest,
		],
	);

	const confirm = useCallback(
		async (
			callId: string,
			decision: "confirm" | "reject",
			modifiedArgs?: Record<string, unknown> | undefined,
			reason?: string | undefined,
		) => {
			if (busy) return;
			const previousPending = pending;
			const targetMsg = messages.find(
				(m): m is ConfirmUiMessage => m.kind === "confirmation" && m.callId === callId,
			);
			const previousResolved = targetMsg?.resolved;

			const nextUnresolved = messages.find(
				(m): m is ConfirmUiMessage =>
					m.kind === "confirmation" && m.callId !== callId && !m.resolved,
			);
			setMessages((prev) =>
				prev.map((m) =>
					m.kind === "confirmation" && m.callId === callId
						? {
								...m,
								resolved: decision,
								args: modifiedArgs ? { ...m.args, ...modifiedArgs } : m.args,
							}
						: m,
				),
			);
			setPending(
				nextUnresolved
					? {
							callId: nextUnresolved.callId,
							name: nextUnresolved.name,
							args: nextUnresolved.args,
						}
					: null,
			);
			setBusy(true);
			setPhase("working");

			const actionName = targetMsg?.name || previousPending?.name || "action";
			const actionArgs = {
				...(targetMsg?.args || previousPending?.args || {}),
				...(modifiedArgs || {}),
			};

			const sessId = (conversationId && conversationId.trim() === conversationId && isPgUuid(conversationId))
				? conversationId
				: generateUuidV7();

			const revertConfirmationUi = () => {
				setMessages((prev) =>
					prev.map((m) => {
						if (m.kind === "confirmation" && m.callId === callId) {
							if (previousResolved !== undefined) {
								return { ...m, resolved: previousResolved };
							}
							const { resolved: _prevResolved, ...rest } = m;
							return rest;
						}
						return m;
					}),
				);
				if (previousPending) {
					setPending(previousPending);
				}
			};

			const activeRuntimeMode = useCopilotStore.getState().settings.runtimeMode;
			const apiRuntimeMode =
				activeRuntimeMode === "desktop_native"
					? "desktop_native"
					: activeRuntimeMode === "android_capacitor"
						? "android_capacitor"
						: "web_browser";
			try {
				const res = await executeCopilotConfirmationWithResult({
					callId,
					decision,
					actionName,
					actionArgs,
					modifiedArgs,
					reason,
					apiBaseUrl,
					sessionId: sessId,
					patientId: typeof targetMsg?.args?.patientId === "string" ? targetMsg.args.patientId : undefined,
					runtimeMode: apiRuntimeMode,
				});
				if (!res.ok) {
					revertConfirmationUi();
					showToast(res.error || "Не удалось подтвердить действие на сервере", "error");
				} else if (decision === "confirm") {
					executeCopilotToolSideEffects({
						toolName: actionName,
						args: actionArgs,
						result: res.result,
						ok: true,
					});
					if (res.undoBatchId) {
						useCopilotStore.getState().registerUndoBatch({
							undoBatchId: res.undoBatchId,
							summaryRu: `Подтверждено: ${resolveToolHumanLabel(actionName).doneRu}`,
							...(typeof targetMsg?.args?.patientId === "string"
								? { patientId: targetMsg.args.patientId }
								: {}),
						});
					}
					if (autoResumeCountRef.current < 3) {
						autoResumeCountRef.current += 1;
						const resRecord = toPlainRecord(res.result);
						const summaryMsg =
							resRecord && typeof resRecord.message === "string"
								? resRecord.message
								: actionName;
						const resumeText = `Подтверждено и выполнено (${summaryMsg}). Заверши задачу и кратко отчитайся врачу.`;
						const copilotState = useCopilotStore.getState();
						const currentUiCtx = getCurrentCopilotUiContext();
						const appState = useAppStore.getState();
						const resolvedResumeTooth = toCleanToothNumber(
							currentUiCtx.activeTooth ?? appState.activeTooth,
						);
						await streamRequest("/api/agent/chat", {
							conversationId: sessId,
							sessionId: sessId,
							message: resumeText,
							messages: [{ role: "user", content: resumeText }],
							...(typeof targetMsg?.args?.patientId === "string"
								? { patientId: targetMsg.args.patientId }
								: currentUiCtx.patientId
									? { patientId: currentUiCtx.patientId }
									: {}),
							...(currentUiCtx.activeVisitId ? { activeVisitId: currentUiCtx.activeVisitId } : {}),
							uiContext: buildFullAgentUiContextPayload(currentUiCtx),
							stream: true,
							...buildAgentPreferencesPayload(copilotState, currentUiCtx, resolvedResumeTooth),
							runtimeMode: apiRuntimeMode,
							interactionMode: copilotState.settings.interactionMode ?? "agent",
						});
					}
				}
			} catch (e) {
				clientLogger.error("Error confirming copilot action:", e);
				revertConfirmationUi();
				showToast("Ошибка при подтверждении действия", "error");
			} finally {
				setBusy(false);
				setPhase(null);
			}
		},
		[
			busy,
			conversationId,
			streamRequest,
			messages,
			pending,
			apiBaseUrl,
			setMessages,
			setPending,
			setBusy,
			setPhase,
		],
	);

	const reset = useCallback(() => {
		if (abortControllerRef.current) {
			abortControllerRef.current.abort();
		}
		resetState();
	}, [abortControllerRef, resetState]);

	const applyNudgeProtocol = useCallback(
		(nudge: CopilotNudge) => {
			const f043 = parseForm043Note(nudge.payload?.visitDraft ?? nudge.payload?.form043);

			if (f043) {
				useVisitStore.getState().setVisitNoteForm((prev) => {
					const appendWithSeparator = (existing?: string, addition?: string) => {
						if (!addition?.trim()) return existing || "";
						if (!existing?.trim()) return addition.trim();
						if (existing.includes(addition.trim())) return existing;
						return `${existing.trim()}\n\n${addition.trim()}`;
					};

					return {
						...prev,
						complaint: appendWithSeparator(prev.complaint, f043.complaint),
						anamnesis: appendWithSeparator(prev.anamnesis, f043.anamnesis),
						objectiveStatus: appendWithSeparator(prev.objectiveStatus, f043.objectiveStatus),
						diagnosis: appendWithSeparator(prev.diagnosis, f043.diagnosis),
						treatmentPlan: appendWithSeparator(prev.treatmentPlan, f043.treatmentPlan),
					};
				});
			}

			setNudges((prev) => prev.filter((n) => n.id !== nudge.id));
		},
		[setNudges],
	);

	const loadNudges = useCallback(async () => {
		try {
			const res = await fetch(`${apiBaseUrl}/api/agent/nudges`, {
				credentials: "include",
				headers: denteClinicalReadHeaders(),
			});
			if (!res.ok) {
				clientLogger.warn("[useCopilotActions] Load nudges HTTP status:", res.status);
				return;
			}
			const rawJson: unknown = await res.json();
			const rootRec = toPlainRecord(rawJson);
			const payload = rootRec && "data" in rootRec ? rootRec.data : rawJson;
			setNudges(extractNudgesList(payload, rootRec));
		} catch (err) {
			clientLogger.warn("[useCopilotActions] Load nudges failed:", err);
			setNudges([]);
		}
	}, [apiBaseUrl, setNudges]);

	const dismissNudge = useCallback(
		async (id: string) => {
			let removed: CopilotNudge | undefined;
			let removedIndex = -1;
			setNudges((prev) => {
				removedIndex = prev.findIndex((n) => n.id === id);
				removed = removedIndex >= 0 ? prev[removedIndex] : undefined;
				return prev.filter((n) => n.id !== id);
			});
			const restore = () => {
				if (!removed) return;
				const item = removed;
				setNudges((prev) => {
					if (prev.some((n) => n.id === item.id)) return prev;
					const next = [...prev];
					next.splice(Math.max(0, Math.min(removedIndex, next.length)), 0, item);
					return next;
				});
			};
			try {
				const res = await fetch(`${apiBaseUrl}/api/agent/dismiss-nudge`, {
					method: "POST",
					credentials: "include",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({ id }),
				});
				if (!res.ok) {
					restore();
					clientLogger.warn("[useCopilotActions] Dismiss nudge HTTP status:", res.status);
					showToast("Не удалось скрыть подсказку — попробуйте ещё раз.", "error");
				}
			} catch (err) {
				restore();
				clientLogger.warn("[useCopilotActions] Dismiss nudge failed:", err);
				showToast("Не удалось скрыть подсказку — проверьте связь и повторите.", "error");
			}
		},
		[apiBaseUrl, setNudges],
	);

	const approveWhatsAppCard = useCallback(
		async (approvalId: string, modifiedReply?: string) => {
			setWhatsappHitLCards((prev) =>
				prev.map((c) =>
					c.approvalId === approvalId ? { ...c, status: "approved" } : c,
				),
			);

			try {
				const res = await fetch(`${apiBaseUrl}/api/agent/proactive/approve`, {
					method: "POST",
					credentials: "include",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({ approvalId, modifiedReply, sendNow: true }),
				});
				if (!res.ok) {
					throw new Error(`HTTP ${res.status}`);
				}
				setProactiveAlerts((prev) =>
					prev.filter(
						(a) =>
							a.id !== `alert_hitl_${approvalId}` &&
							a.data?.approvalId !== approvalId,
					),
				);
			} catch (e) {
				clientLogger.error("Error approving proactive whatsapp card:", e);
				setWhatsappHitLCards((prev) =>
					prev.map((c) =>
						c.approvalId === approvalId ? { ...c, status: "pending" } : c,
					),
				);
				showToast("Не удалось одобрить отправку сообщения", "error");
			}
		},
		[apiBaseUrl, setWhatsappHitLCards, setProactiveAlerts],
	);

	const rejectWhatsAppCard = useCallback(
		async (approvalId: string, reason?: string) => {
			setWhatsappHitLCards((prev) =>
				prev.map((c) =>
					c.approvalId === approvalId ? { ...c, status: "rejected" } : c,
				),
			);

			try {
				const res = await fetch(`${apiBaseUrl}/api/agent/proactive/reject`, {
					method: "POST",
					credentials: "include",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({ approvalId, reason }),
				});
				if (!res.ok) {
					throw new Error(`HTTP ${res.status}`);
				}
				setProactiveAlerts((prev) =>
					prev.filter(
						(a) =>
							a.id !== `alert_hitl_${approvalId}` &&
							a.data?.approvalId !== approvalId,
					),
				);
			} catch (e) {
				clientLogger.error("Error rejecting proactive whatsapp card:", e);
				setWhatsappHitLCards((prev) =>
					prev.map((c) =>
						c.approvalId === approvalId ? { ...c, status: "pending" } : c,
					),
				);
				showToast("Не удалось отклонить карточку сообщения", "error");
			}
		},
		[apiBaseUrl, setWhatsappHitLCards, setProactiveAlerts],
	);

	const dismissProactiveAlert = useCallback(
		async (alertId: string) => {
			let removed: ProactiveAlertCardData | undefined;
			let removedIndex = -1;
			setProactiveAlerts((prev) => {
				removedIndex = prev.findIndex((a) => a.id === alertId);
				removed = removedIndex >= 0 ? prev[removedIndex] : undefined;
				return prev.filter((a) => a.id !== alertId);
			});
			const restore = () => {
				if (!removed) return;
				const item = removed;
				setProactiveAlerts((prev) => {
					if (prev.some((a) => a.id === item.id)) return prev;
					const next = [...prev];
					next.splice(Math.max(0, Math.min(removedIndex, next.length)), 0, item);
					return next;
				});
			};
			try {
				const res = await fetch(`${apiBaseUrl}/api/agent/proactive/dismiss-alert`, {
					method: "POST",
					credentials: "include",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({ alertId }),
				});
				if (!res.ok) {
					restore();
					clientLogger.warn("[useCopilotActions] Dismiss alert HTTP status:", res.status);
					showToast("Не удалось скрыть уведомление — попробуйте ещё раз.", "error");
				}
			} catch (err) {
				restore();
				clientLogger.warn("[useCopilotActions] Dismiss proactive alert failed:", err);
				showToast("Не удалось скрыть уведомление — проверьте связь и повторите.", "error");
			}
		},
		[apiBaseUrl, setProactiveAlerts],
	);

	return {
		send,
		confirm,
		reset,
		applyNudgeProtocol,
		loadNudges,
		dismissNudge,
		approveWhatsAppCard,
		rejectWhatsAppCard,
		dismissProactiveAlert,
	};
}
