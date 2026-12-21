import {
	operatorWorkflowFailureMessage,
	telegramHumanMessage,
} from "../../../AppHelpers";
import { showToast } from "../../../components/GlobalToast";
import { getErrorStatus } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { useClinicDomainInvalidation } from "../../../lib/query/index";
import {
	fetchTelegramOutboxApi,
	sendDueTelegramOutboxApi,
	sendTelegramOutboxItemApi,
} from "../../../services/telegramApi";
import { useAppStore } from "../../../store/appStore";
import { useSettingsStore } from "../../../store/settingsStore";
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
			const nextPage = await fetchTelegramOutboxApi(outboxParams, headers);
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
			const result = await sendTelegramOutboxItemApi(
				itemId,
				telegramOutboxActionQueryString(),
				{
					dryRun: false,
					clientMutationId: mutationId,
				},
				telegramControlPlaneHeaders({
					"Content-Type": "application/json",
				}),
			);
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
			const result = await sendDueTelegramOutboxApi(
				telegramOutboxActionQueryString(),
				{ dryRun: false, limit: 25 },
				telegramControlPlaneHeaders({
					"Content-Type": "application/json",
				}),
			);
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
