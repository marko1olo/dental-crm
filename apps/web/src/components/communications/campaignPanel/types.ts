import { formatBotChannelLabel } from "@dental/shared";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import type { CommunicationsAuthOptions } from "../../../hooks/domains/useCommunicationsQueries";

export type CampaignCriteria = {
	status?: "active" | "archived" | undefined;
	lastVisitBefore?: string | undefined;
	neverVisited?: boolean | undefined;
	hasFutureAppointment?: boolean | undefined;
	debtAtLeastRub?: number | undefined;
	birthdayWithinDays?: number | undefined;
};

export type CampaignItem = {
	id: string;
	title: string;
	channel: string;
	scope: string;
	status: string;
	criteria: CampaignCriteria;
	scheduledAt: string | null;
	launchedAt: string | null;
	completedAt: string | null;
	createdAt: string;
};

export type TemplateOption = {
	id: string;
	title: string;
	channel: string;
	intent: string;
	isActive: boolean;
};

export type TemplateVariable = {
	key: string;
	label: string;
	example: string;
	phi: boolean;
};

export type CampaignPreview = {
	criteria: string[];
	audience: {
		matched: number;
		deliverable: number;
		excluded: {
			no_contact: number;
			no_consent: number;
			excluded_by_criteria: number;
		};
		candidates: { patientId: string; fullName: string }[];
		notes: string[];
	};
	cost: {
		recipients: number;
		segmentsPerMessage: number | null;
		billableUnits: number;
		note: string;
	};
	sampleText: string | null;
	problems: string[];
};

/**
 * Ход рассылки после запуска: сколько сообщений в каком состоянии очереди.
 */
export type CampaignProgress = {
	byStatus: Record<string, number>;
	total: number;
};

export type CampaignPanelProps = {
	initialTemplates?: TemplateOption[] | undefined;
	initialCampaigns?: CampaignItem[] | undefined;
};

export interface CampaignCommQueries {
	getCampaigns?: ((auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
	getCampaignsTemplates?: ((auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
	getCampaignsVariables?: ((auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
	createCampaign?: ((payload: unknown, auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
	previewCampaign?: ((campaignId: string, auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
	getCampaignProgress?: ((campaignId: string, auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
	campaignAction?: ((campaignId: string, action: string, auth?: CommunicationsAuthOptions | null | undefined) => Promise<Response>) | undefined;
}

/** Подписи статусов очереди — те же, что в MessageDeliveryConsole. */
export const outboxStatusLabels: Record<string, string> = {
	queued: "В очереди",
	sending: "Отправляется",
	sent: "Отправлено",
	delivered: "Доставлено",
	failed: "Не удалось",
	cancelled: "Снято",
	suppressed: "Задержано",
};

export const campaignStatusLabels: Record<string, string> = {
	draft: "Черновик",
	scheduled: "Запланирована",
	running: "Выполняется",
	completed: "Завершена",
	cancelled: "Отменена",
};

export const channelLabels: Record<string, string> = {
	sms: formatBotChannelLabel("sms"),
	email: "Почта",
	whatsapp: formatBotChannelLabel("whatsapp"),
	telegram: formatBotChannelLabel("telegram"),
};

function extractHttpStatus(error: unknown): number | null {
	if (typeof error === "object" && error !== null && "status" in error) {
		const s = (error as { status: unknown }).status;
		if (typeof s === "number") return s;
	}
	return null;
}

export async function readJson<T>(response: Response): Promise<T> {
	let payload: unknown = null;
	try {
		payload = await response.json();
	} catch (err: unknown) {
		clientLogger.warn("[campaignPanel] JSON parse failed", { status: response.status, error: String(err) });
		showToast(actionFailureToast("Ошибка ответа сервера", extractHttpStatus(err) ?? response.status), "error");
	}
	if (!response.ok) {
		const message = payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
			? payload.message : `Сервер ответил ${response.status}`;
		throw new Error(message);
	}
	return payload as T;
}
