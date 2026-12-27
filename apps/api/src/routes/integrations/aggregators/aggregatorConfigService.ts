/**
 * aggregatorConfigService.ts — Управление настройками агрегаторов (clinicSettingsV2 +
 * clinicSecretVaultService), резолюция тенантов через publicRouteIndex и расчёт ROI каналов.
 */

import { and, desc, eq, inArray, like } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	clinicSettingsV2,
	clinics,
	crmLeads,
	payments,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	resolvePublicRouteIndex,
	upsertPublicRouteIndex,
} from "../../../security/publicRouteIndex.js";
import { organizationExistsInTenantCtx } from "../../../security/publicTokenResolver.js";
import {
	resolveOperationalVaultSecret,
	upsertClinicSecret,
} from "../../../services/settings/clinicSecretVaultService.js";
import {
	AggregatorGatewayError,
	assertAggregatorSafeUrl,
	isPlainRecord,
} from "./aggregatorTransport.js";
import {
	evaluateStoredIntegrationHealth,
	isTokenExpiredAt,
	maskIntegrationSecret,
	normalizeStoredConnectionStatus,
	parseTokenExpiryIso,
	type IntegrationConnectionStatus,
} from "../integrationAuthHealth.js";
import {
	AGGREGATOR_CHANNELS,
	AGGREGATOR_DISPLAY_NAMES_RU,
	type AggregatorChannel,
	type AggregatorCommissionModel,
	type AggregatorHttpTransportOptions,
	type AggregatorResolvedConfig,
	type AggregatorRoiChannelStats,
	type AggregatorSettingsUpdateBody,
	type AggregatorStoredChannelConfig,
} from "./aggregatorTypes.js";

const logger = createApiLogger("aggregatorConfigService");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function aggregatorSettingKey(channel: AggregatorChannel): string {
	return `integrations.aggregators.${channel}`;
}

export function aggregatorSecretKey(
	channel: AggregatorChannel,
	kind: "api_token" | "webhook_secret",
): string {
	return `aggregators.${channel}.${kind}`;
}

export function mapAggregatorToBookingChannelCode(
	channel: AggregatorChannel,
): "yandex_maps" | "2gis" | "sberhealth" | "napopravku" | null {
	switch (channel) {
		case "yandex_maps":
			return "yandex_maps";
		case "two_gis":
			return "2gis";
		case "sberhealth":
			return "sberhealth";
		case "napopravku":
			return "napopravku";
		case "idoctor_kz":
		case "one_zero_three_by":
			return null;
	}
}

function readBoolProp(rec: Record<string, unknown>, key: string, fallback: boolean): boolean {
	const v = rec[key];
	return typeof v === "boolean" ? v : fallback;
}

function readStrProp(rec: Record<string, unknown>, key: string): string | undefined {
	const v = rec[key];
	return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function readIntProp(rec: Record<string, unknown>, key: string, fallback: number): number {
	const v = rec[key];
	if (typeof v === "number" && Number.isFinite(v) && Number.isInteger(v)) {
		return v;
	}
	return fallback;
}

function parseCommissionModel(raw: unknown): AggregatorCommissionModel {
	if (raw === "fixed_per_visit" || raw === "percent_first_visit" || raw === "none") {
		return raw;
	}
	return "none";
}

function parseStoredConfig(
	channel: AggregatorChannel,
	rawJson: unknown,
): AggregatorStoredChannelConfig {
	const rec = isPlainRecord(rawJson) ? rawJson : {};
	const clinicExternalId = readStrProp(rec, "clinicExternalId") ?? "";
	const orgSlug = readStrProp(rec, "orgSlug");
	const webhookUrl = readStrProp(rec, "webhookUrl");
	const healthProbeUrl = readStrProp(rec, "healthProbeUrl");
	const defaultChairId = readStrProp(rec, "defaultChairId") ?? null;
	const tokenExpiresAt = parseTokenExpiryIso(rec.tokenExpiresAt);
	const lastAuthStatus = normalizeStoredConnectionStatus(rec.lastAuthStatus) ?? undefined;

	return {
		channel,
		isEnabled: readBoolProp(rec, "isEnabled", false),
		clinicExternalId,
		...(orgSlug ? { orgSlug } : {}),
		...(webhookUrl ? { webhookUrl } : {}),
		...(healthProbeUrl ? { healthProbeUrl } : {}),
		autoConfirmBookings: readBoolProp(rec, "autoConfirmBookings", true),
		yandexBusinessPaidContract: readBoolProp(rec, "yandexBusinessPaidContract", false),
		commissionModel: parseCommissionModel(rec.commissionModel),
		commissionKopecks: Math.max(0, readIntProp(rec, "commissionKopecks", 0)),
		commissionBps: Math.min(10000, Math.max(0, readIntProp(rec, "commissionBps", 0))),
		slotHorizonDays: Math.min(90, Math.max(1, readIntProp(rec, "slotHorizonDays", 14))),
		defaultChairId,
		...(tokenExpiresAt ? { tokenExpiresAt } : {}),
		...(lastAuthStatus ? { lastAuthStatus } : {}),
		updatedAtIso: readStrProp(rec, "updatedAtIso") ?? new Date(0).toISOString(),
	};
}

async function readVaultSecretSafe(
	tx: TenantDb,
	organizationId: string,
	channel: AggregatorChannel,
	secretKey: string,
): Promise<string | null> {
	try {
		const res = await resolveOperationalVaultSecret(organizationId, secretKey, { tx });
		const val = res?.plaintext?.trim();
		return val && val.length > 0 ? val : null;
	} catch (err: unknown) {
		logger.error(
			{ organizationId, channel, secretKey, err: safeLogError(err) },
			"Failed to decrypt aggregator secret from clinic vault; refusing fallback",
		);
		throw new AggregatorGatewayError(
			channel,
			"AGGREGATOR_SECRET_DECRYPT_FAILED",
			"Не удалось расшифровать ключ агрегатора из хранилища клиники. Сохраните его заново в настройках.",
			500,
		);
	}
}

export async function loadAggregatorConfigInTx(
	tx: TenantDb,
	organizationId: string,
	channel: AggregatorChannel,
	includeSecrets = true,
): Promise<AggregatorResolvedConfig> {
	const [row] = await tx
		.select({ valueJson: clinicSettingsV2.valueJson })
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				eq(clinicSettingsV2.settingKey, aggregatorSettingKey(channel)),
			),
		)
		.limit(1);

	const stored = parseStoredConfig(channel, row?.valueJson);
	const apiToken = includeSecrets
		? await readVaultSecretSafe(tx, organizationId, channel, aggregatorSecretKey(channel, "api_token"))
		: null;
	const webhookSecret = includeSecrets
		? await readVaultSecretSafe(tx, organizationId, channel, aggregatorSecretKey(channel, "webhook_secret"))
		: null;

	return {
		...stored,
		organizationId,
		apiToken,
		webhookSecret,
	};
}

export async function listAggregatorConfigsInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<
	Array<{
		readonly channel: AggregatorChannel;
		readonly displayName: string;
		readonly isEnabled: boolean;
		readonly clinicExternalId: string;
		readonly orgSlug?: string | undefined;
		readonly webhookUrl?: string | undefined;
		readonly healthProbeUrl?: string | undefined;
		readonly autoConfirmBookings: boolean;
		readonly yandexBusinessPaidContract: boolean;
		readonly commissionModel: AggregatorCommissionModel;
		readonly commissionKopecks: number;
		readonly commissionBps: number;
		readonly slotHorizonDays: number;
		readonly hasApiToken: boolean;
		readonly hasWebhookSecret: boolean;
		readonly apiTokenMasked: string | null;
		readonly webhookSecretMasked: string | null;
		readonly tokenExpiresAt: string | null;
		readonly connectionStatus: IntegrationConnectionStatus;
		readonly needsReauth: boolean;
		readonly retryable: boolean;
		readonly statusMessageRu: string;
		readonly updatedAtIso: string;
	}>
> {
	const clinicPrimary = await resolveClinicPrimaryIdInTx(tx, organizationId);
	const keys = AGGREGATOR_CHANNELS.map(aggregatorSettingKey);
	const rows = await tx
		.select({
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				inArray(clinicSettingsV2.settingKey, keys),
			),
		)
		.limit(AGGREGATOR_CHANNELS.length);

	const byKey = new Map<string, unknown>();
	for (const r of rows) {
		byKey.set(r.settingKey, r.valueJson);
	}

	const out: Array<{
		readonly channel: AggregatorChannel;
		readonly displayName: string;
		readonly isEnabled: boolean;
		readonly clinicExternalId: string;
		readonly orgSlug?: string | undefined;
		readonly webhookUrl?: string | undefined;
		readonly healthProbeUrl?: string | undefined;
		readonly autoConfirmBookings: boolean;
		readonly yandexBusinessPaidContract: boolean;
		readonly commissionModel: AggregatorCommissionModel;
		readonly commissionKopecks: number;
		readonly commissionBps: number;
		readonly slotHorizonDays: number;
		readonly hasApiToken: boolean;
		readonly hasWebhookSecret: boolean;
		readonly apiTokenMasked: string | null;
		readonly webhookSecretMasked: string | null;
		readonly tokenExpiresAt: string | null;
		readonly connectionStatus: IntegrationConnectionStatus;
		readonly needsReauth: boolean;
		readonly retryable: boolean;
		readonly statusMessageRu: string;
		readonly updatedAtIso: string;
	}> = [];

	for (const channel of AGGREGATOR_CHANNELS) {
		const stored = parseStoredConfig(channel, byKey.get(aggregatorSettingKey(channel)));
		const apiToken = await readVaultSecretSafe(
			tx,
			organizationId,
			channel,
			aggregatorSecretKey(channel, "api_token"),
		);
		const webhookSecret = await readVaultSecretSafe(
			tx,
			organizationId,
			channel,
			aggregatorSecretKey(channel, "webhook_secret"),
		);
		const authHealth = evaluateStoredIntegrationHealth({
			isConfigured: stored.isEnabled && Boolean(stored.clinicExternalId),
			hasCredential: Boolean(apiToken || webhookSecret),
			tokenExpiresAt: stored.tokenExpiresAt ?? parseTokenExpiryIso(apiToken),
			lastAuthStatus: stored.lastAuthStatus,
			integrationName: AGGREGATOR_DISPLAY_NAMES_RU[channel],
			clinicTimezone: clinicPrimary.timezone,
		});
		out.push({
			channel,
			displayName: AGGREGATOR_DISPLAY_NAMES_RU[channel],
			isEnabled: stored.isEnabled,
			clinicExternalId: stored.clinicExternalId,
			...(stored.orgSlug ? { orgSlug: stored.orgSlug } : {}),
			...(stored.webhookUrl ? { webhookUrl: stored.webhookUrl } : {}),
			...(stored.healthProbeUrl ? { healthProbeUrl: stored.healthProbeUrl } : {}),
			autoConfirmBookings: stored.autoConfirmBookings,
			yandexBusinessPaidContract: stored.yandexBusinessPaidContract,
			commissionModel: stored.commissionModel,
			commissionKopecks: stored.commissionKopecks,
			commissionBps: stored.commissionBps,
			slotHorizonDays: stored.slotHorizonDays,
			hasApiToken: Boolean(apiToken),
			hasWebhookSecret: Boolean(webhookSecret),
			apiTokenMasked: maskIntegrationSecret(apiToken),
			webhookSecretMasked: maskIntegrationSecret(webhookSecret),
			tokenExpiresAt: authHealth.tokenExpiresAt,
			connectionStatus: authHealth.connectionStatus,
			needsReauth: authHealth.needsReauth,
			retryable: authHealth.retryable,
			statusMessageRu: authHealth.statusMessageRu,
			updatedAtIso: stored.updatedAtIso,
		});
	}

	return out;
}

export async function validateAggregatorSettingsUrls(
	body: AggregatorSettingsUpdateBody,
	transport?: AggregatorHttpTransportOptions,
): Promise<void> {
	const transportOpts: AggregatorHttpTransportOptions = {
		...transport,
		allowTestLoopback: transport?.allowTestLoopback === true,
	};
	if (body.webhookUrl) {
		await assertAggregatorSafeUrl(body.channel, body.webhookUrl, transportOpts);
	}
	if (body.healthProbeUrl) {
		await assertAggregatorSafeUrl(body.channel, body.healthProbeUrl, transportOpts);
	}
}

export async function saveAggregatorSettingsInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly actorUserId: string | null;
		readonly body: AggregatorSettingsUpdateBody;
	},
): Promise<{
	readonly config: AggregatorStoredChannelConfig;
	readonly publicIndexTokens: readonly string[];
}> {
	const { organizationId, body } = params;
	const now = new Date();
	const parsedExpiry =
		body.tokenExpiresAt !== undefined
			? parseTokenExpiryIso(body.tokenExpiresAt)
			: parseTokenExpiryIso(body.apiToken);
	const initialAuthStatus: IntegrationConnectionStatus = isTokenExpiredAt(parsedExpiry)
		? "expired"
		: "connected";
	const stored: AggregatorStoredChannelConfig = {
		channel: body.channel,
		isEnabled: body.isEnabled,
		clinicExternalId: body.clinicExternalId,
		...(body.orgSlug ? { orgSlug: body.orgSlug } : {}),
		...(body.webhookUrl ? { webhookUrl: body.webhookUrl } : {}),
		...(body.healthProbeUrl ? { healthProbeUrl: body.healthProbeUrl } : {}),
		autoConfirmBookings: body.autoConfirmBookings,
		yandexBusinessPaidContract: body.yandexBusinessPaidContract,
		commissionModel: body.commissionModel,
		commissionKopecks: body.commissionKopecks,
		commissionBps: body.commissionBps,
		slotHorizonDays: body.slotHorizonDays,
		...(body.defaultChairId !== undefined ? { defaultChairId: body.defaultChairId } : {}),
		...(parsedExpiry ? { tokenExpiresAt: parsedExpiry } : {}),
		lastAuthStatus: initialAuthStatus,
		updatedAtIso: now.toISOString(),
	};

	const settingKey = aggregatorSettingKey(body.channel);
	await tx
		.insert(clinicSettingsV2)
		.values({
			organizationId,
			scopeType: "org",
			scopeId: organizationId,
			settingKey,
			valueJson: stored,
			valueVersion: 1,
			updatedByUserId: params.actorUserId,
			createdAt: now,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [
				clinicSettingsV2.organizationId,
				clinicSettingsV2.scopeType,
				clinicSettingsV2.scopeId,
				clinicSettingsV2.settingKey,
			],
			set: {
				valueJson: stored,
				updatedByUserId: params.actorUserId,
				updatedAt: now,
			},
		});

	if (body.apiToken) {
		await upsertClinicSecret({
			organizationId,
			scopeType: "org",
			scopeId: organizationId,
			secretKey: aggregatorSecretKey(body.channel, "api_token"),
			providerGroup: "network",
			plaintextValue: body.apiToken,
			actorUserId: params.actorUserId,
			changeSource: "api",
			reason: `API-токен агрегатора ${body.channel}`,
			tx,
		});
	}

	if (body.webhookSecret) {
		await upsertClinicSecret({
			organizationId,
			scopeType: "org",
			scopeId: organizationId,
			secretKey: aggregatorSecretKey(body.channel, "webhook_secret"),
			providerGroup: "network",
			plaintextValue: body.webhookSecret,
			actorUserId: params.actorUserId,
			changeSource: "api",
			reason: `Секрет вебхука агрегатора ${body.channel}`,
			tx,
		});
	}

	const tokens: string[] = [`agg:${body.channel}:${body.clinicExternalId}`];
	const mapped = mapAggregatorToBookingChannelCode(body.channel);
	if (mapped) {
		tokens.push(`${mapped}:${body.clinicExternalId}`);
	}
	if (body.orgSlug) {
		tokens.push(`agg_slug:${body.orgSlug}`);
	}

	return {
		config: stored,
		publicIndexTokens: tokens,
	};
}

export async function recordAggregatorAuthStatusInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly channel: AggregatorChannel;
		readonly authStatus: IntegrationConnectionStatus;
	},
): Promise<void> {
	const settingKey = aggregatorSettingKey(params.channel);
	const [existing] = await tx
		.select({ valueJson: clinicSettingsV2.valueJson })
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, params.organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, params.organizationId),
				eq(clinicSettingsV2.settingKey, settingKey),
			),
		)
		.limit(1);

	if (!existing || !isPlainRecord(existing.valueJson)) {
		return;
	}
	const now = new Date();
	await tx
		.update(clinicSettingsV2)
		.set({
			valueJson: {
				...existing.valueJson,
				lastAuthStatus: params.authStatus,
				updatedAtIso: now.toISOString(),
			},
			updatedAt: now,
		})
		.where(
			and(
				eq(clinicSettingsV2.organizationId, params.organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, params.organizationId),
				eq(clinicSettingsV2.settingKey, settingKey),
			),
		);
}

export async function indexAggregatorPublicRoutes(
	organizationId: string,
	tokens: readonly string[],
): Promise<void> {
	for (const rawToken of tokens) {
		await upsertPublicRouteIndex({
			kind: "booking_channel_clinic",
			rawToken,
			organizationId,
		});
	}
}

export async function resolveAggregatorOrgByClinicExternalId(
	channel: AggregatorChannel,
	clinicExternalId: string,
): Promise<string | null> {
	const clean = clinicExternalId.trim();
	if (!clean) return null;

	const primary = await resolvePublicRouteIndex(
		"booking_channel_clinic",
		`agg:${channel}:${clean}`,
	);
	if (primary.status === "found") return primary.organizationId;

	const mapped = mapAggregatorToBookingChannelCode(channel);
	if (mapped) {
		const hubRes = await resolvePublicRouteIndex(
			"booking_channel_clinic",
			`${mapped}:${clean}`,
		);
		if (hubRes.status === "found") return hubRes.organizationId;
	}

	const medflexRes = await resolvePublicRouteIndex("medflex_clinic", clean);
	if (medflexRes.status === "found") return medflexRes.organizationId;

	if (UUID_RE.test(clean)) {
		return organizationExistsInTenantCtx(clean);
	}
	return null;
}

export async function resolveAggregatorOrgBySlug(
	rawSlug: string,
): Promise<string | null> {
	const clean = rawSlug.trim();
	if (!clean) return null;

	if (UUID_RE.test(clean)) {
		const verified = await organizationExistsInTenantCtx(clean);
		if (verified) return verified;
	}

	const aggSlugRes = await resolvePublicRouteIndex(
		"booking_channel_clinic",
		`agg_slug:${clean}`,
	);
	if (aggSlugRes.status === "found") return aggSlugRes.organizationId;

	const mobileSlugRes = await resolvePublicRouteIndex(
		"clinic_mobile_app_slug",
		clean,
	);
	if (mobileSlugRes.status === "found") return mobileSlugRes.organizationId;

	const dicomAeLower = await resolvePublicRouteIndex("dicom_ae", clean.toLowerCase());
	if (dicomAeLower.status === "found") return dicomAeLower.organizationId;

	const dicomAeExact = await resolvePublicRouteIndex("dicom_ae", clean);
	if (dicomAeExact.status === "found") return dicomAeExact.organizationId;

	const medflexRes = await resolvePublicRouteIndex("medflex_clinic", clean);
	if (medflexRes.status === "found") return medflexRes.organizationId;

	return null;
}

export async function resolveClinicPrimaryIdInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<{ readonly clinicId: string; readonly timezone: string | null }> {
	const [clinic] = await tx
		.select({ id: clinics.id, timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	return {
		clinicId: clinic?.id ?? organizationId,
		timezone: clinic?.timezone ?? null,
	};
}

export function computeExpectedCommissionBigInt(
	config: Pick<
		AggregatorStoredChannelConfig,
		"commissionModel" | "commissionKopecks" | "commissionBps"
	>,
	servicePriceKopecks: bigint,
): bigint {
	if (config.commissionModel === "fixed_per_visit") {
		return BigInt(Math.max(0, config.commissionKopecks));
	}
	if (config.commissionModel === "percent_first_visit") {
		const bps = BigInt(Math.max(0, config.commissionBps));
		return (servicePriceKopecks * bps + 5_000n) / 10_000n;
	}
	return 0n;
}

export async function computeAggregatorRoiReportInTx(
	tx: TenantDb,
	organizationId: string,
	filterChannel?: AggregatorChannel,
): Promise<{
	readonly organizationId: string;
	readonly channels: readonly AggregatorRoiChannelStats[];
}> {
	const eventRows = await tx
		.select({
			key: clinicSettingsV2.settingKey,
			responseBody: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				like(clinicSettingsV2.settingKey, "aggregator-evt:%"),
			),
		)
		.orderBy(desc(clinicSettingsV2.createdAt))
		.limit(1000);
	const configs = await listAggregatorConfigsInTx(tx, organizationId);
	const leadRows = await tx
		.select({
			id: crmLeads.id,
			source: crmLeads.source,
			phone: crmLeads.phone,
		})
		.from(crmLeads)
		.where(eq(crmLeads.organizationId, organizationId))
		.limit(1000);
	const apptRows = await tx
		.select({
			id: appointments.id,
			patientId: appointments.patientId,
			status: appointments.status,
			attributionReason: appointments.attributionReason,
		})
		.from(appointments)
		.where(eq(appointments.organizationId, organizationId))
		.limit(1000);
	const paymentRows = await tx
		.select({
			patientId: payments.patientId,
			amountKopecks: payments.amountKopecks,
			status: payments.status,
		})
		.from(payments)
		.where(eq(payments.organizationId, organizationId))
		.limit(1000);

	const targetChannels = filterChannel ? [filterChannel] : [...AGGREGATOR_CHANNELS];
	const configByChannel = new Map(configs.map((c) => [c.channel, c]));

	const patientRevenueByPatient = new Map<string, bigint>();
	for (const p of paymentRows) {
		if (p.status !== "paid" && p.status !== "refunded") continue;
		const prev = patientRevenueByPatient.get(p.patientId) ?? 0n;
		const amt = BigInt(p.amountKopecks);
		const signed = p.status === "refunded" ? -(amt < 0n ? -amt : amt) : amt;
		patientRevenueByPatient.set(p.patientId, prev + signed);
	}

	const stats: AggregatorRoiChannelStats[] = [];

	for (const channel of targetChannels) {
		let clicksCount = 0;
		let bookedCount = 0;
		let confirmedCount = 0;
		let visitedCount = 0;
		let canceledCount = 0;
		let noShowCount = 0;
		let expectedCommission = 0n;
		let commissionSaved = 0n;

		const prefix = `aggregator-evt:${channel}:`;
		const bookedAppointments = new Set<string>();
		const waivedBookings = new Set<string>();

		for (const row of eventRows) {
			if (!row.key.startsWith(prefix)) continue;
			const body = isPlainRecord(row.responseBody) ? row.responseBody : {};
			const evType = typeof body.eventType === "string" ? body.eventType : "";
			const apptId = typeof body.appointmentId === "string" ? body.appointmentId : "";
			const extId = typeof body.externalBookingId === "string" ? body.externalBookingId : "";
			const rawExpected =
				typeof body.expectedCommissionKopecks === "string" && /^\d+$/.test(body.expectedCommissionKopecks)
					? BigInt(body.expectedCommissionKopecks)
					: 0n;
			const rawSaved =
				typeof body.commissionSavedKopecks === "string" && /^\d+$/.test(body.commissionSavedKopecks)
					? BigInt(body.commissionSavedKopecks)
					: 0n;

			if (evType === "slot_clicked") {
				clicksCount += 1;
			} else if (evType === "booked") {
				bookedCount += 1;
				expectedCommission += rawExpected;
				if (apptId) bookedAppointments.add(apptId);
			} else if (evType === "confirmed") {
				confirmedCount += 1;
			} else if (evType === "visited") {
				visitedCount += 1;
			} else if (evType === "canceled") {
				canceledCount += 1;
				commissionSaved += rawSaved;
				if (extId) waivedBookings.add(extId);
			} else if (evType === "no_show") {
				noShowCount += 1;
				commissionSaved += rawSaved;
				if (extId) waivedBookings.add(extId);
			}
		}

		// Also include appointments attributed via acquisitionChannel:${channel}
		const attributedPatients = new Set<string>();
		for (const appt of apptRows) {
			if (
				appt.attributionReason === `acquisitionChannel=${channel}` ||
				bookedAppointments.has(appt.id)
			) {
				if (appt.patientId) attributedPatients.add(appt.patientId);
			}
		}
		// Ensure leads count is reflected if events weren't written directly
		const channelLeadsCount = leadRows.filter((l) => l.source === channel).length;
		if (bookedCount === 0 && channelLeadsCount > 0) {
			bookedCount = channelLeadsCount;
		}

		let revenueKopecks = 0n;
		for (const pid of attributedPatients) {
			const rev = patientRevenueByPatient.get(pid) ?? 0n;
			if (rev > 0n) revenueKopecks += rev;
		}

		const netExpectedCommission =
			expectedCommission > commissionSaved ? expectedCommission - commissionSaved : 0n;

		const cfg = configByChannel.get(channel);
		stats.push({
			channel,
			displayName: AGGREGATOR_DISPLAY_NAMES_RU[channel],
			yandexBusinessPaidContract: cfg?.yandexBusinessPaidContract ?? false,
			clicksCount,
			bookedCount,
			confirmedCount,
			visitedCount,
			canceledCount,
			noShowCount,
			expectedCommissionKopecks: netExpectedCommission.toString(),
			commissionSavedKopecks: commissionSaved.toString(),
			revenueKopecks: revenueKopecks.toString(),
		});
	}

	return {
		organizationId,
		channels: stats,
	};
}
