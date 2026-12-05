import type {
	DenteTelegramOutboxResponse,
	DenteTelegramOutboxSendDueResponse,
	DenteTelegramOutboxSendResponse,
} from "@dental/shared";
import {
	operatorWorkflowFailureMessage,
	responseErrorMessage,
	telegramHumanMessage,
} from "../../../AppHelpers";
import { showToast } from "../../../components/GlobalToast";
import { getErrorStatus } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { useClinicDomainInvalidation } from "../../../lib/query/index";
import { useAppStore } from "../../../store/appStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { fetchWithHandling } from "../../../utils/networkUtils";
import type {
	UseTelegramBroadcastCampaignsOptions,
	UseTelegramBroadcastCampaignsResult,
} from "./types";
import { useShallow } from "zustand/react/shallow";

export function useTelegramBroadcastCampaigns({
	setError,
	telegramControlPlaneHeaders,
	loadTelegramControlPlane,
	telegramOutboxRequestParams,
	telegramOutboxActionQueryString,
}: UseTelegramBroadcastCampaignsOptions): UseTelegramBroadcastCampaignsResult {
	const invalidateDomains = useClinicDomainInvalidation();
	const {
		isTelegramSendingDue,
		setIsTelegramSendingDue,
		isTelegramOutboxLoadingMore,
		setIsTelegramOutboxLoadingMore,
	} = useAppStore(useShallow((s) => ({ isTelegramSendingDue: s.isTelegramSendingDue, setIsTelegramSendingDue: s.setIsTelegramSendingDue, isTelegramOutboxLoadingMore: s.isTelegramOutboxLoadingMore, setIsTelegramOutboxLoadingMore: s.setIsTelegramOutboxLoadingMore })));

	const {
		telegramOutbox,
		setTelegramOutbox,
		telegramSendingItemId,
		setTelegramSendingItemId,
		telegramAdminSecretSession,
		telegramAdminSecretDraft,
	} = useSettingsStore(useShallow((s) => ({ telegramOutbox: s.telegramOutbox, setTelegramOutbox: s.setTelegramOutbox, telegramSendingItemId: s.telegramSendingItemId, setTelegramSendingItemId: s.setTelegramSendingItemId, telegramAdminSecretSession: s.telegramAdminSecretSession, telegramAdminSecretDraft: s.telegramAdminSecretDraft })));

	async function loadMoreTelegramOutbox() {
		if (!telegramOutbox?.nextCursor || isTelegramOutboxLoadingMore) return;
		setIsTelegramOutboxLoadingMore(true);
		try {
			const headers = telegramControlPlaneHeaders(
				{},
				telegramAdminSecretSession || telegramAdminSecretDraft,
			);
			const outboxParams = telegramOutboxRequestParams(
				telegramOutbox.nextCursor,
			);
			const response = await fetchWithHandling(
				`/api/telegram/outbox?${outboxParams.toString()}`,
				{ cache: "no-store", headers },
			);
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(response, "Очередь Telegram"),
				);
			const nextPage = (await response.json()) as DenteTelegramOutboxResponse;
			setTelegramOutbox((current) => {
				if (!current) return nextPage;
				const knownIds = new Set(current.items.map((item) => item.id));
				return {
					...nextPage,
					items: [
						...current.items,
						...nextPage.items.filter((item) => !knownIds.has(item.id)),
					],
				};
			});
		} catch (telegramError) {
			showToast(
				actionFailureToast(
					"Очередь Telegram не загрузилась",
					getErrorStatus(telegramError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Очередь Telegram не загрузилась",
					telegramError,
				),
			);
		} finally {
			setIsTelegramOutboxLoadingMore(false);
		}
	}

	async function sendTelegramOutboxItem(itemId: string) {
		if (telegramSendingItemId || isTelegramSendingDue) {
			setError("Дождитесь завершения текущей отправки Telegram.");
			return;
		}
		setTelegramSendingItemId(itemId);
		try {
			const mutationId =
				typeof crypto !== "undefined" && "randomUUID" in crypto
					? crypto.randomUUID()
					: `telegram-send-${Date.now()}`;
			const response = await fetchWithHandling(
				`/api/telegram/outbox/${encodeURIComponent(itemId)}/send${telegramOutboxActionQueryString()}`,
				{
					method: "POST",
					headers: telegramControlPlaneHeaders({
						"Content-Type": "application/json",
					}),
					body: JSON.stringify({
						dryRun: false,
						clientMutationId: mutationId,
					}),
				},
			);
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(
						response,
						"Сообщение Telegram не отправлено",
					),
				);
			const result = (await response.json()) as DenteTelegramOutboxSendResponse;
			if (result.status === "blocked" || result.status === "failed") {
				const warning = result.warnings?.[0]
					? telegramHumanMessage(result.warnings?.[0])
					: "";
				const reason = telegramHumanMessage(result.blockedReason) || warning;
				setError(
					`Отправка Telegram заблокирована${reason ? `: ${reason}` : ""}`,
				);
				await loadTelegramControlPlane({ silent: true });
				return;
			}
			setError(null);
			await loadTelegramControlPlane({ silent: true });
			if (result.status === "sent") await invalidateDomains(["patients", "schedule"]);
		} catch (telegramError) {
			showToast(
				actionFailureToast(
					"Сообщение Telegram не отправлено",
					getErrorStatus(telegramError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Сообщение Telegram не отправлено",
					telegramError,
				),
			);
		} finally {
			setTelegramSendingItemId(null);
		}
	}

	async function sendDueTelegramOutbox() {
		if (isTelegramSendingDue || telegramSendingItemId) {
			setError("Дождитесь завершения текущей отправки Telegram.");
			return;
		}
		if (!telegramOutbox?.dueCount) {
			setError("Telegram: готовых сообщений к отправке нет.");
			return;
		}
		setIsTelegramSendingDue(true);
		try {
			const response = await fetchWithHandling(
				`/api/telegram/outbox/send-due${telegramOutboxActionQueryString()}`,
				{
					method: "POST",
					headers: telegramControlPlaneHeaders({
						"Content-Type": "application/json",
					}),
					body: JSON.stringify({ dryRun: false, limit: 25 }),
				},
			);
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(
						response,
						"Готовые Telegram-сообщения не отправлены",
					),
				);
			const result =
				(await response.json()) as DenteTelegramOutboxSendDueResponse;
			await loadTelegramControlPlane({ silent: true });
			if (result.sentCount > 0) await invalidateDomains(["patients", "schedule"]);
			setError(
				result.sentCount > 0
					? `Telegram: отправлено ${result.sentCount}, проверено ${result.attemptedCount}.`
					: "Telegram: готовых сообщений к отправке нет.",
			);
		} catch (telegramError) {
			showToast(
				actionFailureToast(
					"Готовые Telegram-сообщения не отправлены",
					getErrorStatus(telegramError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Готовые Telegram-сообщения не отправлены",
					telegramError,
				),
			);
		} finally {
			setIsTelegramSendingDue(false);
		}
	}

	return {
		loadMoreTelegramOutbox,
		sendTelegramOutboxItem,
		sendDueTelegramOutbox,
	};
}
