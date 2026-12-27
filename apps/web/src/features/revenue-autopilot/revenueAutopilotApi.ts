import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	parseJsonEnvelope,
} from "../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders";
import { fetchPatientConsents } from "../../components/documents/services/documentsApiClient";
import { clientLogger } from "../../services/logging/clientLogger";
import { saveSettingsBatchRawRequest } from "../../services/settingsApi";
import {
	AUTOPILOT_SETTINGS_KEYS,
	attributedPaymentsReportSchema,
	autopilotOverviewResponseSchema,
	autopilotSequencesResponseSchema,
	callIntelligenceResponseSchema,
	clinicalHandoffsResponseSchema,
	createClinicalHandoffResponseSchema,
	curatorBriefResponseSchema,
	growthTickResponseSchema,
	messengerOverviewChannelSchema,
	npsFeedbackResponseSchema,
	patientConsentItemSchema,
	resolvedAutopilotSettingsSchema,
	type AttributedPaymentsReportDto,
	type AutopilotCircuitKey,
	type AutopilotCockpitSnapshot,
	type AutopilotOverviewDto,
	type AutopilotSequenceDto,
	type CallIntelligenceItemDto,
	type ClinicalHandoffDto,
	type CockpitPeriod,
	type CuratorBriefDto,
	type GrowthTickResponseDto,
	type MessengerOverviewChannelDto,
	type NpsFeedbackItemDto,
	type PatientAutopilotContextDto,
} from "./revenueAutopilotContracts";

const messengerOverviewEnvelopeSchema = z.object({
	channels: z.array(messengerOverviewChannelSchema).default([]),
});

const stopSequenceResponseSchema = z.object({
	success: z.boolean().optional(),
	ok: z.boolean().optional(),
	status: z.string().nullable().optional(),
});

const launchGapOfferResponseSchema = z.object({
	dispatched: z.boolean(),
	offerId: z.string().optional(),
	waveNumber: z.number().int().optional(),
	sentClaimsCount: z.number().int().nonnegative().default(0),
	reason: z.string().optional(),
});

const resolveNpsResponseSchema = z.object({
	success: z.boolean().optional(),
	ok: z.boolean().optional(),
});

const rescueCallResponseSchema = z.object({
	ok: z.boolean(),
	reason: z.string().optional(),
});

const batchSettingsResultSchema = z.object({
	ok: z.boolean().optional(),
	updatedCount: z.number().int().nonnegative().optional(),
});

const patientConsentsResponseSchema = z.object({
	consents: z.array(patientConsentItemSchema).default([]),
});

function buildPeriodRange(period: CockpitPeriod): { readonly fromIso: string; readonly toIso: string } {
	const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
	const toDate = new Date();
	const fromDate = new Date(toDate.getTime() - days * 24 * 60 * 60 * 1000);
	return {
		fromIso: fromDate.toISOString(),
		toIso: toDate.toISOString(),
	};
}

function readBooleanSetting(
	resolved: Record<string, { readonly key: string; readonly value?: unknown }>,
	key: string,
	fallback: boolean,
): boolean {
	const entry = resolved[key];
	if (!entry) return fallback;
	return typeof entry.value === "boolean" ? entry.value : fallback;
}

function readStringSetting(
	resolved: Record<string, { readonly key: string; readonly value?: unknown }>,
	key: string,
	fallback: string,
): string {
	const entry = resolved[key];
	if (!entry) return fallback;
	return typeof entry.value === "string" && entry.value.trim().length > 0
		? entry.value.trim()
		: fallback;
}

export async function fetchAutopilotOverview(signal?: AbortSignal): Promise<AutopilotOverviewDto> {
	const res = await fetch("/api/revenue/autopilot/overview", {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal ? { signal } : {}),
	});
	return parseJsonEnvelope(
		res,
		autopilotOverviewResponseSchema,
		"Не удалось загрузить сводку автопилота выручки",
	);
}

export async function fetchAutopilotSequences(params?: {
	readonly status?: string | undefined;
	readonly limit?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<readonly AutopilotSequenceDto[]> {
	const search = new URLSearchParams();
	if (params?.status) search.set("status", params.status);
	if (params?.limit) search.set("limit", String(params.limit));
	const suffix = search.toString();
	const res = await fetch(
		`/api/revenue/autopilot/sequences${suffix ? `?${suffix}` : ""}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(params?.signal ? { signal: params.signal } : {}),
		},
	);
	const parsed = await parseJsonEnvelope(
		res,
		autopilotSequencesResponseSchema,
		"Не удалось загрузить цепочки автосопровождения",
	);
	return parsed.items;
}

export async function fetchNpsFeedbackList(
	limit = 60,
	signal?: AbortSignal,
): Promise<readonly NpsFeedbackItemDto[]> {
	const res = await fetch(`/api/revenue/reputation/nps?limit=${encodeURIComponent(String(limit))}`, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal ? { signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		npsFeedbackResponseSchema,
		"Не удалось загрузить оценки пациентов",
	);
	return parsed.items;
}

export async function fetchCallIntelligenceList(
	limit = 40,
	signal?: AbortSignal,
): Promise<readonly CallIntelligenceItemDto[]> {
	const res = await fetch(`/api/revenue/calls/intelligence?limit=${encodeURIComponent(String(limit))}`, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal ? { signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		callIntelligenceResponseSchema,
		"Не удалось загрузить разбор входящих звонков",
	);
	return parsed.items;
}

export async function fetchAttributedPaymentsReport(params?: {
	readonly period?: CockpitPeriod | undefined;
	readonly limit?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<AttributedPaymentsReportDto> {
	const search = new URLSearchParams();
	if (params?.period) {
		const { fromIso, toIso } = buildPeriodRange(params.period);
		search.set("from", fromIso);
		search.set("to", toIso);
	}
	search.set("limit", String(params?.limit ?? 80));
	const res = await fetch(
		`/api/revenue/autopilot/attributed-payments?${search.toString()}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(params?.signal ? { signal: params.signal } : {}),
		},
	);
	return parseJsonEnvelope(
		res,
		attributedPaymentsReportSchema,
		"Не удалось загрузить реестр оплаченных чеков",
	);
}

export async function fetchMessengersOverview(
	signal?: AbortSignal,
): Promise<readonly MessengerOverviewChannelDto[]> {
	const res = await fetch("/api/messengers/overview", {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal ? { signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		messengerOverviewEnvelopeSchema,
		"Не удалось загрузить статус каналов связи",
	);
	return parsed.channels;
}

export async function fetchAutopilotSettings(
	signal?: AbortSignal,
): Promise<Record<string, { readonly key: string; readonly value?: unknown }>> {
	const keysParam = encodeURIComponent(AUTOPILOT_SETTINGS_KEYS.join(","));
	const res = await fetch(`/api/settings/v2/resolved?keys=${keysParam}`, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal ? { signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		resolvedAutopilotSettingsSchema,
		"Не удалось прочитать настройки автопилота",
	);
	return parsed.resolved;
}

export function buildAutopilotCockpitSnapshot(params: {
	readonly overview: AutopilotOverviewDto;
	readonly sequences: readonly AutopilotSequenceDto[];
	readonly npsItems: readonly NpsFeedbackItemDto[];
	readonly calls: readonly CallIntelligenceItemDto[];
	readonly handoffs?: readonly ClinicalHandoffDto[] | undefined;
	readonly attribution: AttributedPaymentsReportDto;
	readonly channels: readonly MessengerOverviewChannelDto[];
	readonly settings: Record<string, { readonly key: string; readonly value?: unknown }>;
}): AutopilotCockpitSnapshot {
	const masterEnabled = readBooleanSetting(
		params.settings,
		"autopilot.general.master_enabled",
		true,
	);
	const quietHoursStart = readStringSetting(
		params.settings,
		"autopilot.general.quiet_hours_start",
		"21:00",
	);
	const quietHoursEnd = readStringSetting(
		params.settings,
		"autopilot.general.quiet_hours_end",
		"09:00",
	);

	const circuits: Record<AutopilotCircuitKey, boolean> = {
		plan_hunter: readBooleanSetting(params.settings, "autopilot.plan_hunter.enabled", true),
		gap_filler: readBooleanSetting(params.settings, "autopilot.gap_filler.enabled", true),
		noshow_cascade: readBooleanSetting(params.settings, "autopilot.noshow.cascade_enabled", true),
		reputation_shield: readBooleanSetting(params.settings, "autopilot.nps.enabled", true),
		telephony_rescue: readBooleanSetting(
			params.settings,
			"autopilot.general.sms_cascade_enabled",
			true,
		),
		birthday_loyalty: readBooleanSetting(
			params.settings,
			"loyalty.birthday.congrats_enabled",
			true,
		),
	};

	const earnedNetKopecks = params.attribution.summary.netAttributedKopecks;

	let potentialCallsKopecks = 0;
	for (const call of params.calls) {
		if (call.rescueStatus !== "booked" && call.rescueStatus !== "dismissed") {
			potentialCallsKopecks += Math.max(0, call.estimatedLostKopecks);
		}
	}

	const gapChannel = params.attribution.summary.channels.find(
		(ch) => ch.channel === "gap_filler",
	);
	const claimedOfferCount = params.overview.offersByStatus
		.filter((o) => o.status === "claimed")
		.reduce((sum, o) => sum + o.count, 0);
	const filledGapsCount = Math.max(claimedOfferCount, gapChannel?.count ?? 0);
	const filledGapsKopecks = gapChannel?.netKopecks ?? 0;

	let ratingSum = 0;
	let negativeInterceptedCount = 0;
	let pendingReactionCount = 0;
	for (const item of params.npsItems) {
		ratingSum += item.rating;
		if (item.rating <= 3 || item.shieldOutcome === "escalated_private") {
			negativeInterceptedCount += 1;
			if (!item.resolvedAt) {
				pendingReactionCount += 1;
			}
		}
	}
	const averageNpsRating =
		params.npsItems.length > 0
			? Number((ratingSum / params.npsItems.length).toFixed(1))
			: null;

	return {
		masterEnabled,
		quietHoursStart,
		quietHoursEnd,
		circuits,
		overview: params.overview,
		sequences: params.sequences,
		npsItems: params.npsItems,
		calls: params.calls,
		handoffs: params.handoffs ?? [],
		attribution: params.attribution,
		channels: params.channels,
		earnedNetKopecks,
		potentialInWorkKopecks: potentialCallsKopecks,
		filledGapsCount,
		filledGapsKopecks,
		averageNpsRating,
		negativeInterceptedCount,
		pendingReactionCount,
	};
}

export async function fetchRevenueCockpitSnapshot(
	period: CockpitPeriod,
	signal?: AbortSignal,
	options?: { readonly isSoloDoctor?: boolean | undefined },
): Promise<AutopilotCockpitSnapshot> {
	const [overview, sequences, npsItems, calls, attribution, channels, settings, handoffs] =
		await Promise.all([
			fetchAutopilotOverview(signal),
			fetchAutopilotSequences({ limit: 60, signal }),
			fetchNpsFeedbackList(60, signal),
			fetchCallIntelligenceList(40, signal),
			fetchAttributedPaymentsReport({ period, limit: 80, signal }),
			fetchMessengersOverview(signal),
			fetchAutopilotSettings(signal),
			options?.isSoloDoctor
				? Promise.resolve<readonly ClinicalHandoffDto[]>([])
				: fetchClinicalHandoffsList({ limit: 50, signal }),
		]);

	return buildAutopilotCockpitSnapshot({
		overview,
		sequences,
		npsItems,
		calls,
		handoffs,
		attribution,
		channels,
		settings,
	});
}

export async function fetchClinicalHandoffsList(params?: {
	readonly status?: ClinicalHandoffDto["status"] | undefined;
	readonly limit?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<readonly ClinicalHandoffDto[]> {
	const search = new URLSearchParams();
	if (params?.status) search.set("status", params.status);
	search.set("limit", String(params?.limit ?? 50));
	const res = await fetch(`/api/revenue/handoffs?${search.toString()}`, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(params?.signal ? { signal: params.signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		clinicalHandoffsResponseSchema,
		"Не удалось загрузить передачи пациентов между врачами",
	);
	return parsed.hiddenInSoloMode ? [] : parsed.items;
}

export async function createClinicalHandoffRequest(params: {
	readonly patientId: string;
	readonly fromDoctorId: string;
	readonly toDoctorId?: string | undefined;
	readonly targetSpecialty: string;
	readonly urgency: "urgent" | "routine" | "planned";
	readonly reason: string;
	readonly slaHours?: number | undefined;
}): Promise<ClinicalHandoffDto> {
	const res = await fetch("/api/revenue/handoffs", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			patientId: params.patientId,
			fromDoctorId: params.fromDoctorId,
			...(params.toDoctorId ? { toDoctorId: params.toDoctorId } : {}),
			targetSpecialty: params.targetSpecialty.trim(),
			urgency: params.urgency,
			reason: params.reason.trim(),
			...(params.slaHours !== undefined ? { slaHours: params.slaHours } : {}),
		}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		createClinicalHandoffResponseSchema,
		"Не удалось создать передачу пациента",
	);
	return parsed.handoff;
}

export async function runRevenueGrowthTickRequest(params?: {
	readonly includeWarrantyRecall?: boolean | undefined;
	readonly includeNdfl13?: boolean | undefined;
	readonly includeBirthdays?: boolean | undefined;
	readonly includeHandoffs?: boolean | undefined;
	readonly includeClinicalLoops?: boolean | undefined;
}): Promise<GrowthTickResponseDto> {
	const res = await fetch("/api/revenue/growth/run-tick", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			includeWarrantyRecall: params?.includeWarrantyRecall ?? true,
			includeNdfl13: params?.includeNdfl13 ?? true,
			includeBirthdays: params?.includeBirthdays ?? true,
			includeHandoffs: params?.includeHandoffs ?? true,
			includeClinicalLoops: params?.includeClinicalLoops ?? true,
		}),
	});
	return parseJsonEnvelope(
		res,
		growthTickResponseSchema,
		"Не удалось запустить проверку сценариев автопилота",
	);
}

export async function toggleAutopilotSettingRequest(params: {
	readonly key: string;
	readonly value: boolean;
}): Promise<void> {
	const res = await saveSettingsBatchRawRequest({
		items: [
			{
				scopeType: "org",
				scopeId: null,
				key: params.key,
				value: params.value,
			},
		],
		changeSource: "ui",
		reason: "Переключение параметра автопилота выручки",
	});
	await parseJsonEnvelope(
		res,
		batchSettingsResultSchema,
		"Не удалось сохранить настройку автопилота",
	);
}

export async function stopAutopilotSequenceRequest(
	sequenceId: string,
	reason?: string,
): Promise<void> {
	const res = await fetch(
		`/api/revenue/autopilot/sequences/${encodeURIComponent(sequenceId)}/stop`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(reason ? { reason } : {}),
		},
	);
	await parseJsonEnvelope(
		res,
		stopSequenceResponseSchema,
		"Не удалось остановить автоцепочку",
	);
}

export async function launchGapOfferWaveRequest(
	offerId: string,
	maxCandidates?: number,
): Promise<{
	readonly dispatched: boolean;
	readonly sentClaimsCount: number;
	readonly waveNumber?: number | undefined;
	readonly reason?: string | undefined;
}> {
	const res = await fetch(
		`/api/revenue/gap-filler/offers/${encodeURIComponent(offerId)}/launch`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(
				maxCandidates !== undefined ? { maxCandidates } : {},
			),
		},
	);
	return parseJsonEnvelope(
		res,
		launchGapOfferResponseSchema,
		"Не удалось запустить волну приглашений",
	);
}

export async function resolveNpsFeedbackRequest(params: {
	readonly npsId: string;
	readonly resolutionNote: string;
	readonly acknowledgeOnly?: boolean | undefined;
}): Promise<void> {
	const res = await fetch(
		`/api/revenue/reputation/nps/${encodeURIComponent(params.npsId)}/resolve`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				resolutionNote: params.resolutionNote,
				...(params.acknowledgeOnly !== undefined
					? { acknowledgeOnly: params.acknowledgeOnly }
					: {}),
			}),
		},
	);
	await parseJsonEnvelope(
		res,
		resolveNpsResponseSchema,
		"Не удалось закрыть обращение по оценке",
	);
}

export async function sendCallRescueRequest(params: {
	readonly analysisId: string;
	readonly channel: "auto" | "whatsapp" | "telegram" | "sms";
	readonly messageText?: string | undefined;
	readonly dismiss?: boolean | undefined;
}): Promise<{ readonly ok: boolean; readonly reason?: string | undefined }> {
	const res = await fetch(
		`/api/revenue/calls/${encodeURIComponent(params.analysisId)}/rescue`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				channel: params.channel,
				...(params.messageText !== undefined ? { messageText: params.messageText } : {}),
				...(params.dismiss !== undefined ? { dismiss: params.dismiss } : {}),
			}),
		},
	);
	const parsed = await parseJsonEnvelope(
		res,
		rescueCallResponseSchema,
		"Не удалось отправить сообщение по звонку",
	);
	if (!parsed.ok && !params.dismiss) {
		throw new HttpResponseError(
			parsed.reason || "Канал связи недоступен для отправки",
			422,
		);
	}
	return parsed;
}

export async function generateCuratorBriefRequest(params: {
	readonly planId: string;
	readonly focusQuestion?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<CuratorBriefDto> {
	const res = await fetch(
		`/api/revenue/curator/brief/${encodeURIComponent(params.planId)}`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(
				params.focusQuestion ? { focusQuestion: params.focusQuestion } : {},
			),
			...(params.signal ? { signal: params.signal } : {}),
		},
	);
	const parsed = await parseJsonEnvelope(
		res,
		curatorBriefResponseSchema,
		"Не удалось сформировать шпаргалку по плану лечения",
	);
	return parsed.brief;
}

export async function fetchPatientAutopilotContext(
	patientId: string,
	signal?: AbortSignal,
): Promise<PatientAutopilotContextDto> {
	const headers = denteClinicalReadHeaders({ Accept: "application/json" });
	const [sequencesRes, consentsResult] = await Promise.all([
		fetch("/api/revenue/autopilot/sequences?status=active&limit=50", {
			method: "GET",
			headers,
			...(signal ? { signal } : {}),
		}),
		fetchPatientConsents(patientId, signal).catch((consentErr: unknown) => {
			if (consentErr instanceof DOMException && consentErr.name === "AbortError") {
				throw consentErr;
			}
			if (consentErr instanceof HttpResponseError && consentErr.status >= 500) {
				throw new HttpResponseError("Сервис согласий временно недоступен", consentErr.status);
			}
			clientLogger.warn("[revenueAutopilotApi] fetchPatientConsents failed; marking service consent unknown", {
				patientId,
				error: consentErr instanceof Error ? consentErr.message : String(consentErr),
			});
			return null;
		}),
	]);

	const sequencesData = await parseJsonEnvelope(
		sequencesRes,
		autopilotSequencesResponseSchema,
		"Не удалось проверить активные автоцепочки пациента",
	);

	const activeSequence =
		sequencesData.items.find((seq) => seq.patientId === patientId) ?? null;

	// Fail-closed (152-ФЗ): отсутствие ответа или невалидная схема согласий не считаются разрешением.
	let serviceConsentGranted = false;
	let serviceConsentStatus: "granted" | "revoked" | "unknown" = "unknown";
	let marketingConsentGranted = false;
	if (consentsResult) {
		const consentsParsed = patientConsentsResponseSchema.safeParse(consentsResult);
		if (!consentsParsed.success) {
			clientLogger.warn("[revenueAutopilotApi] Invalid patient consents payload; marking consent unknown", {
				patientId,
				issues: consentsParsed.error.issues.length,
			});
		} else {
			serviceConsentStatus = "granted";
			serviceConsentGranted = true;
			for (const item of consentsParsed.data.consents) {
				const kind = (item.kind ?? item.consentKind ?? "").toLowerCase();
				const scope = (item.scope ?? "").toLowerCase();
				const status = (item.status ?? item.state ?? "").toLowerCase();
				const isGranted = status === "granted" || status === "signed" || status === "active";
				const isRevoked = status === "revoked" || status === "declined" || status === "withdrawn";
				if (kind.includes("marketing") || scope === "marketing") {
					if (isGranted) marketingConsentGranted = true;
					if (isRevoked) marketingConsentGranted = false;
				}
				if (scope === "service" && isRevoked) {
					serviceConsentStatus = "revoked";
					serviceConsentGranted = false;
				}
			}
		}
	}

	return {
		activeSequence,
		serviceConsentGranted,
		serviceConsentStatus,
		marketingConsentGranted,
	};
}
