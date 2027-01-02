import { useCallback, useEffect, useRef } from "react";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { hasClinicalAuthToken } from "../../../lib/denteRequestHeaders";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { safeLocalStorageGetItem } from "../../../lib/safeLocalStorage";
import { useAppStore } from "../../../store/appStore";
import { replaceTombstonedCopilotThread } from "../../../store/copilotStore";
import { isPlainRecord } from "../../../utils/typeGuards";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import {
	fetchAgentProactivePendingApi,
	type AgentHitlCard,
	type AgentProactiveAlert,
	type AgentProactivePendingResponse,
} from "../client/v2v5AiBrainApi";
import type {
	CopilotPhase,
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	WhatsAppApprovalCard,
} from "./types";
import { streamCopilotChat, toCleanUuid } from "../client/copilotStreamClient";
import { createStreamEventHandler } from "./copilotStreamEventHandler";

function normalizeProactiveCategory(
	raw: string,
): ProactiveAlertCardData["category"] {
	switch (raw) {
		case "whatsapp_emergency":
		case "ztl_status":
		case "retention":
		case "gap_filler":
		case "emr_draft":
		case "clinical_alert":
		case "general_message":
			return raw;
		default:
			return "clinical_alert";
	}
}

function normalizeHitlChannel(
	raw: string,
): WhatsAppApprovalCard["channel"] {
	if (raw === "telegram" || raw === "sms") return raw;
	return "whatsapp";
}

function normalizeHitlUrgency(
	raw: string,
): WhatsAppApprovalCard["urgency"] {
	if (raw === "CRITICAL" || raw === "URGENT") return raw;
	return "NORMAL";
}

export function mapProactivePendingResponseToUiState(
	response: AgentProactivePendingResponse,
): {
	readonly alerts: ProactiveAlertCardData[];
	readonly hitlCards: WhatsAppApprovalCard[];
} {
	const alerts: ProactiveAlertCardData[] = response.alerts.map(
		(alert: AgentProactiveAlert): ProactiveAlertCardData => ({
			id: alert.id,
			urgency: alert.urgency,
			title: alert.title,
			...(alert.subtitle !== undefined ? { subtitle: alert.subtitle } : {}),
			description: alert.description,
			timestamp: alert.timestamp,
			...(alert.patientId !== undefined ? { patientId: alert.patientId } : {}),
			...(alert.patientName !== undefined ? { patientName: alert.patientName } : {}),
			...(alert.patientPhone !== undefined ? { patientPhone: alert.patientPhone } : {}),
			category: normalizeProactiveCategory(alert.category),
			actions: alert.actions.map((act) => ({
				id: act.id,
				label: act.label,
				kind: act.kind,
				...(act.prompt !== undefined ? { prompt: act.prompt } : {}),
				...(act.actionType !== undefined ? { actionType: act.actionType } : {}),
				...(act.payload !== undefined ? { payload: act.payload } : {}),
			})),
		}),
	);

	const hitlCards: WhatsAppApprovalCard[] = response.hitlCards.map(
		(card: AgentHitlCard): WhatsAppApprovalCard => ({
			approvalId: card.approvalId,
			patientId: card.patientId,
			patientName: card.patientName,
			phone: card.phone ?? "",
			intent: card.intent,
			urgency: normalizeHitlUrgency(card.urgency),
			incomingSnippet: card.incomingSnippet,
			draftReply: card.draftReply,
			channel: normalizeHitlChannel(card.channel),
			confidenceScore: card.confidenceScore,
			...(card.actionPrompt !== undefined ? { actionPrompt: card.actionPrompt } : {}),
			createdAt: card.createdAt,
			status: "pending",
		}),
	);

	return { alerts, hitlCards };
}

interface UseCopilotStreamParams {
	apiBaseUrl: string;
	isOpen: boolean;
	setPhase: (phase: CopilotPhase) => void;
	setMessages: React.Dispatch<React.SetStateAction<CopilotUiMessage[]>>;
	setPending: (pending: PendingConfirmation | null) => void;
	setProactiveAlerts: React.Dispatch<
		React.SetStateAction<ProactiveAlertCardData[]>
	>;
	setWhatsappHitLCards: React.Dispatch<
		React.SetStateAction<WhatsAppApprovalCard[]>
	>;
	cacheNames: (toolName: string, result: unknown, args?: Record<string, unknown>) => void;
	onLiveStepsChange?: ((steps: CopilotLiveStep[]) => void) | undefined;
	onSessionResolved?: ((sessionId: string) => void) | undefined;
	onRunStarted?: ((runId: string) => void) | undefined;
	onTaintedLabelsDetected?: ((labels: readonly string[]) => void) | undefined;
	onPlanUpdated?: ((plan: unknown) => void) | undefined;
}

export function useCopilotStream({
	apiBaseUrl,
	isOpen,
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
}: UseCopilotStreamParams) {
	const abortControllerRef = useRef<AbortController | null>(null);

	const loadProactivePending = useCallback(async () => {
		if (!hasClinicalAuthToken()) {
			setProactiveAlerts([]);
			setWhatsappHitLCards([]);
			return;
		}
		try {
			const appState = useAppStore.getState();
			const patientId =
				appState.activePatientId ||
				safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_active_patient_id")) ||
				undefined;
			const visitId = appState.dashboard?.activeVisit?.id || undefined;
			const pending = await fetchAgentProactivePendingApi({
				...(patientId ? { patientId } : {}),
				...(visitId ? { visitId } : {}),
			});
			const mapped = mapProactivePendingResponseToUiState(pending);
			setProactiveAlerts(mapped.alerts);
			setWhatsappHitLCards(mapped.hitlCards);
		} catch (err: unknown) {
			clientLogger.warn("[useCopilotStream] loadProactivePending error:", err);
			showToast(
				"Не удалось загрузить входящие задачи ассистента. Нажмите «Повторить».",
				"error",
				6000,
				{
					label: "Повторить",
					onAction: () => {
						void loadProactivePending();
					},
				},
			);
		}
	}, [setProactiveAlerts, setWhatsappHitLCards]);

	const buildFreshEventHandler = useCallback(
		() =>
			createStreamEventHandler({
				apiBaseUrl,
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
			}),
		[
			apiBaseUrl,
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
		],
	);

	const streamRequest = useCallback(
		async (pathStr: string, body: unknown, staleSessionRetried = false): Promise<void> => {
			if (abortControllerRef.current) {
				abortControllerRef.current.abort();
			}
			const controller = new AbortController();
			abortControllerRef.current = controller;
			// Свежий обработчик на каждый ход: исключаем утечку tracker и liveSteps между сообщениями.
			const turnEventHandler = buildFreshEventHandler();

			try {
				const raw: Record<string, unknown> = isPlainRecord(body) ? body : {};
				const result = await streamCopilotChat({
					apiBaseUrl,
					endpoint: pathStr,
					rawBody: raw,
					signal: controller.signal,
					onEvent: turnEventHandler,
				});

				if (!result.ok) {
					const staleSessionId = toCleanUuid(
						typeof raw.sessionId === "string"
							? raw.sessionId
							: typeof raw.conversationId === "string"
								? raw.conversationId
								: undefined,
					);
					if (result.status === 404 && staleSessionId && !staleSessionRetried) {
						const freshSessionId = generateUuidV7();
						replaceTombstonedCopilotThread(staleSessionId, freshSessionId);
						showToast("Предыдущий диалог завершён — начат новый", "info");
						const retryBody: Record<string, unknown> = {
							...raw,
							sessionId: freshSessionId,
							conversationId: freshSessionId,
						};
						await streamRequest(pathStr, retryBody, true);
						return;
					}
					turnEventHandler("error", {
						detail: result.error || `HTTP ${result.status}: ${result.statusText}`,
					});
					showToast(
						"Сбой соединения со шлюзом ИИ. Нажмите «Повторить» для повторной отправки.",
						"error",
						6000,
						{
							label: "Повторить",
							onAction: () => {
								void streamRequest(pathStr, body, staleSessionRetried);
							},
						},
					);
					return;
				}
			} catch (err: unknown) {
				if (!(err instanceof Error && err.name === "AbortError")) {
					turnEventHandler("error", { detail: String(err) });
					showToast(
						"Сетевой сбой при обращении к ИИ-копайлоту. Нажмите «Повторить» для повторной отправки.",
						"error",
						6000,
						{
							label: "Повторить",
							onAction: () => {
								void streamRequest(pathStr, body, staleSessionRetried);
							},
						},
					);
				}
			} finally {
				if (abortControllerRef.current === controller) {
					abortControllerRef.current = null;
				}
			}
		},
		[apiBaseUrl, buildFreshEventHandler],
	);

	// Clinical alerts sync on drawer open (Mandate 8v: quiet background sync, zero phantom stream)
	useEffect(() => {
		if (!isOpen) return;
		void loadProactivePending();
	}, [isOpen, loadProactivePending]);

	// Cleanup on unmount (Rotten Seeds invariant)
	useEffect(() => {
		return () => {
			if (abortControllerRef.current) {
				abortControllerRef.current.abort();
			}
		};
	}, []);

	return {
		streamRequest,
		loadProactivePending,
		abortControllerRef,
	};
}
