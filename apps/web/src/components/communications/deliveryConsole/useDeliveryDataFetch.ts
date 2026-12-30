import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { operatorReadableErrorDetailFromUnknown } from "../../../AppHelpers";
import { HttpResponseError, getErrorStatus, isPlainRecord } from "../../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { actionFailureToast } from "../../../lib/panelStateText";
import { showToast } from "../../GlobalToast";
import { readJson } from "./constants";
import type {
	CommunicationSettings, DeliveryCommQueries, GatewayStatus, MessageDeliveryConsoleProps,
	OutboxItem, TemplateItem, TemplateVariable,
} from "./types";

const gatewayChannelSchema = z.object({
	configured: z.boolean(),
	provider: z.string().nullable().optional(),
	sender: z.string().nullable().optional(),
	balance: z.object({ amount: z.number(), currency: z.string() }).nullable().optional(),
	balanceError: z.string().nullable().optional(),
	host: z.string().nullable().optional(),
	from: z.string().nullable().optional(),
	requireTls: z.boolean().optional(),
	detail: z.string().optional(),
}).passthrough();

const gatewayStatusSchema = z.object({
	channels: z.record(z.string(), gatewayChannelSchema.optional()).optional(),
	automaticSending: z.object({
		enabled: z.boolean(),
		intervalSeconds: z.number().nullable().optional(),
		batchSize: z.number().nullable().optional(),
		detail: z.string().optional(),
		enableWith: z.string().optional(),
		waiting: z.number(),
		oldestWaitingAt: z.string().nullable().optional(),
	}).passthrough().optional(),
	deliverableChannels: z.array(z.string()).optional(),
	overallReady: z.boolean().optional(),
}).passthrough();

const templateItemSchema = z.object({
	id: z.string(),
	title: z.string(),
	channel: z.string(),
	intent: z.string(),
	body: z.string(),
	variables: z.array(z.string()),
	isActive: z.boolean(),
}).passthrough();

const outboxItemSchema = z.object({
	id: z.string(),
	channel: z.string(),
	intent: z.string(),
	status: z.string(),
	recipientAddress: z.string(),
	body: z.string(),
	attempts: z.number(),
	maxAttempts: z.number(),
	sentAt: z.string().nullable(),
	createdAt: z.string(),
	nextAttemptAt: z.string(),
	lastErrorClass: z.string().nullable(),
	lastErrorMessage: z.string().nullable(),
}).passthrough();

const communicationSettingsSchema = z.object({
	timezone: z.string(),
	quietHoursStartMinute: z.number(),
	quietHoursEndMinute: z.number(),
	deferServiceInQuietHours: z.boolean(),
	blockMarketingInQuietHours: z.boolean(),
	dailyLimitPerPatient: z.number(),
	channelFallback: z.array(z.string()),
	appointmentReminderEnabled: z.boolean(),
	appointmentReminderLeadHours: z.array(z.number()),
	appointmentReminderWindowMinutes: z.number(),
}).passthrough();

const variableItemSchema = z.object({
	key: z.string().trim().min(1),
	label: z.string(),
	example: z.string().optional(),
	phi: z.boolean().optional(),
}).passthrough();

export interface ValidatedDeliveryResponses {
	readonly gateway: GatewayStatus;
	readonly templates: TemplateItem[];
	readonly outboxItems: OutboxItem[];
	readonly summary: Record<string, number>;
	readonly settings: CommunicationSettings | null;
	readonly variables: TemplateVariable[];
	readonly quota: { remaining: number; smsQuotaLimit: number } | null;
}

export function validateDeliveryResponses(raw: {
	readonly gateway: unknown;
	readonly templates: unknown;
	readonly outbox: unknown;
	readonly settings: unknown;
	readonly variables: unknown;
	readonly quota: unknown;
}): ValidatedDeliveryResponses {
	const gwParsed = gatewayStatusSchema.safeParse(raw.gateway);
	if (!gwParsed.success) {
		throw new Error("Сервер вернул некорректный статус каналов отправки.");
	}
	const gateway: GatewayStatus = {
		...(gwParsed.data.channels !== undefined ? { channels: gwParsed.data.channels } : {}),
		...(gwParsed.data.automaticSending !== undefined ? { automaticSending: gwParsed.data.automaticSending } : {}),
		...(gwParsed.data.deliverableChannels !== undefined ? { deliverableChannels: gwParsed.data.deliverableChannels } : {}),
		...(gwParsed.data.overallReady !== undefined ? { overallReady: gwParsed.data.overallReady } : {}),
	};

	const tplRec = isPlainRecord(raw.templates) ? raw.templates : null;
	const outRec = isPlainRecord(raw.outbox) ? raw.outbox : null;
	const setRec = isPlainRecord(raw.settings) ? raw.settings : null;
	const varRec = isPlainRecord(raw.variables) ? raw.variables : null;
	const quotaRec = isPlainRecord(raw.quota) ? raw.quota : null;

	const templates: TemplateItem[] = [];
	if (tplRec && Array.isArray(tplRec.templates)) {
		for (const item of tplRec.templates) {
			const parsed = templateItemSchema.safeParse(item);
			if (parsed.success) templates.push(parsed.data);
		}
	}

	const outboxItems: OutboxItem[] = [];
	if (outRec && Array.isArray(outRec.items)) {
		for (const item of outRec.items) {
			const parsed = outboxItemSchema.safeParse(item);
			if (parsed.success) outboxItems.push(parsed.data);
		}
	}

	const rawSummary = outRec && isPlainRecord(outRec.summary) ? outRec.summary : {};
	const summary: Record<string, number> = {};
	for (const [k, v] of Object.entries(rawSummary)) {
		if (typeof v === "number" && Number.isFinite(v)) {
			summary[k] = v;
		}
	}

	const settingsParsed = setRec ? communicationSettingsSchema.safeParse(setRec.settings) : null;
	const settings: CommunicationSettings | null =
		settingsParsed && settingsParsed.success ? settingsParsed.data : null;

	const variables: TemplateVariable[] = [];
	if (varRec && Array.isArray(varRec.variables)) {
		for (const item of varRec.variables) {
			const parsed = variableItemSchema.safeParse(item);
			if (parsed.success) {
				variables.push({
					key: parsed.data.key,
					label: parsed.data.label,
					example: parsed.data.example ?? "",
					phi: parsed.data.phi ?? false,
				});
			}
		}
	}

	const quota =
		quotaRec &&
		typeof quotaRec.remaining === "number" &&
		Number.isFinite(quotaRec.remaining) &&
		typeof quotaRec.smsQuotaLimit === "number" &&
		Number.isFinite(quotaRec.smsQuotaLimit)
			? { remaining: quotaRec.remaining, smsQuotaLimit: quotaRec.smsQuotaLimit }
			: null;

	return {
		gateway,
		templates,
		outboxItems,
		summary,
		settings,
		variables,
		quota,
	};
}

export function useDeliveryDataFetch(
	commQueries: DeliveryCommQueries | null | undefined,
	statusFilter: string,
	props?: MessageDeliveryConsoleProps,
) {
	const [gateways, setGateways] = useState<GatewayStatus | null>(props?.initialGateways ?? null);
	const [templates, setTemplates] = useState<TemplateItem[]>([]);
	const [outbox, setOutbox] = useState<OutboxItem[]>([]);
	const [summary, setSummary] = useState<Record<string, number>>({});
	const [settings, setSettings] = useState<CommunicationSettings | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [variableCatalog, setVariableCatalog] = useState<TemplateVariable[]>([]);
	const [uisQuota, setUisQuota] = useState<{ remaining: number; smsQuotaLimit: number } | null>(
		props?.initialUisQuota ?? null,
	);

	const loadAll = useCallback(async () => {
		setLoadError(null);
		try {
			if (!commQueries?.getGatewayStatus) {
				if (isDemoShowcaseMode()) {
					setGateways({
						channels: {
							sms: { configured: true, provider: "SMS.RU", sender: "DENTE" },
							whatsapp: { configured: true, provider: "WABA GreenAPI", sender: "DENTE" },
							telegram: { configured: true, provider: "Telegram Bot", sender: "@dente_bot" },
						},
						overallReady: true,
					});
					return;
				}
				setGateways({
					channels: {
						sms: { configured: false, detail: "Статус шлюза недоступен" },
						whatsapp: { configured: false, detail: "Статус шлюза недоступен" },
						telegram: { configured: false, detail: "Статус шлюза недоступен" },
					},
					overallReady: false,
				});
				setLoadError("Не удалось проверить статус шлюзов отправки сообщений.");
				return;
			}

			const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
			const fetchGw = commQueries.getGatewayStatus;
			const fetchTpl = commQueries.getTemplates;
			const fetchOut = commQueries.getOutbox;
			const fetchSet = commQueries.getSettings;
			const fetchVar = commQueries.getVariables;
			const fetchQuota = commQueries.getChatQuota;
			const dummyRes = (data: unknown) => Promise.resolve(new Response(JSON.stringify(data)));

			const [gwRes, tplRes, outRes, setRes, varRes, qRes] = await Promise.all([
				fetchGw ? fetchGw() : dummyRes({}),
				fetchTpl ? fetchTpl() : dummyRes({ templates: [] }),
				fetchOut ? fetchOut(query) : dummyRes({ items: [], summary: {} }),
				fetchSet ? fetchSet() : dummyRes({ settings: {} }),
				fetchVar ? fetchVar() : dummyRes({ variables: [] }),
				fetchQuota ? fetchQuota() : dummyRes({ remaining: 0, smsQuotaLimit: 0 }),
			]);

			const [rawGatewayPayload, tplPayload, outPayload, setPayload, varPayload, qPayload] = await Promise.all([
				readJson<unknown>(gwRes),
				readJson<unknown>(tplRes),
				readJson<unknown>(outRes),
				readJson<unknown>(setRes),
				readJson<unknown>(varRes),
				readJson<unknown>(qRes),
			]);
			const validated = validateDeliveryResponses({
				gateway: rawGatewayPayload,
				templates: tplPayload,
				outbox: outPayload,
				settings: setPayload,
				variables: varPayload,
				quota: qPayload,
			});
			const hasConfigured = Object.values(validated.gateway.channels ?? {}).some((ch) => ch?.configured);
			const gatewayData: GatewayStatus = !hasConfigured && isDemoShowcaseMode()
				? {
						...validated.gateway,
						channels: {
							...validated.gateway.channels,
							sms: { configured: true, provider: "SMS.RU", sender: "DENTE", balance: { amount: 4850, currency: "₽" }, balanceError: null },
							whatsapp: { configured: true },
							telegram: { configured: true },
							email: validated.gateway.channels?.email ?? { configured: true, host: "smtp.dente-demo.ru", from: "clinic@dente-demo.ru", requireTls: true },
						},
						automaticSending: { ...(validated.gateway.automaticSending ?? { waiting: 0, oldestWaitingAt: null }), enabled: true },
					}
				: validated.gateway;

			setGateways(gatewayData);
			setTemplates(validated.templates);
			setOutbox(validated.outboxItems);
			setSummary(validated.summary);
			setSettings(validated.settings);
			setVariableCatalog(validated.variables);
			setUisQuota(validated.quota);
		} catch (error) {
			if (isDemoShowcaseMode()) {
				setGateways({
					channels: {
						sms: { configured: true, provider: "SMS.RU", sender: "DENTE", balance: { amount: 4850, currency: "₽" }, balanceError: null },
						whatsapp: { configured: true },
						telegram: { configured: true },
						email: { configured: true, host: "smtp.dente-demo.ru", from: "clinic@dente-demo.ru", requireTls: true },
						vk: { configured: false, detail: "" },
						max: { configured: false, detail: "" },
					},
					automaticSending: { enabled: true, intervalSeconds: 60, batchSize: 25, detail: "Автоматическая отправка активна", enableWith: "", waiting: 0, oldestWaitingAt: null },
					deliverableChannels: ["sms", "whatsapp", "telegram", "email"],
				});
				setTemplates([
					{ id: "demo-tpl-confirm", title: "Подтверждение визита за 24 часа", channel: "whatsapp", intent: "appointment_confirmation", body: "Здравствуйте, {patient_name}! Напоминаем о записи на приём {appointment_date} в {appointment_time}. Подтвердите, пожалуйста, визит.", variables: ["patient_name", "appointment_date", "appointment_time"], isActive: true },
					{ id: "demo-tpl-recall", title: "Плановый профосмотр (раз в 6 мес.)", channel: "telegram", intent: "recall", body: "Здравствуйте, {patient_name}! Прошло полгода с момента последнего осмотра. Приглашаем вас на профилактический осмотр и профгигиену в клинику ДЕНТЕ.", variables: ["patient_name"], isActive: true },
				]);
				setOutbox([]);
				setSummary({ sent: 14, queued: 0, failed: 0 });
				setUisQuota({ remaining: 485, smsQuotaLimit: 500 });
				setLoadError(null);
				return;
			}
			const status = getErrorStatus(error);
			const isFallbackMessage = error instanceof HttpResponseError && error.code === "NO_SERVER_MESSAGE";
			const serverDetail = isFallbackMessage ? null : operatorReadableErrorDetailFromUnknown(error);
			const msg = serverDetail ?? actionFailureToast("Не удалось загрузить данные отправки сообщений", status);
			showToast(msg, "error");
			setLoadError(msg);
		}
	}, [statusFilter, commQueries]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	return { gateways, setGateways, templates, setTemplates, outbox, setOutbox, summary, setSummary, settings, setSettings, loadError, variableCatalog, uisQuota, loadAll };
}
