import { z } from "zod";
import {
	RELEASE_CHANNELS,
	releaseChannelSchema,
	type ReleaseChannel,
} from "../release/releaseContracts.js";

// --- Hybrid Fleet Telemetry, Canary Rollout & Nightly Restore Drill ---

export const FLEET_RELEASE_CHANNELS = RELEASE_CHANNELS;

export const fleetReleaseChannelSchema = releaseChannelSchema;
export type FleetReleaseChannel = ReleaseChannel;

export const FLEET_ROLLOUT_PERCENTAGES: Readonly<
	Record<FleetReleaseChannel, number>
> = {
	canary: 5,
	early: 20,
	stable: 100,
	pinned: 0,
};

export const FLEET_HEARTBEAT_MAX_BYTES = 2048;

export const registerFleetNodeSchema = z
	.object({
		clinicId: z.string().uuid().nullable().optional(),
		nodeFingerprint: z.string().trim().min(8).max(128),
		ed25519PublicKeyPem: z.string().trim().min(32).max(2048),
		releaseChannel: fleetReleaseChannelSchema.default("stable"),
		pinnedVersion: z.string().trim().min(1).max(64).nullable().optional(),
		appVersion: z.string().trim().min(1).max(64),
		migrationHead: z.string().trim().min(1).max(160),
		osPlatform: z.string().trim().min(1).max(64),
	})
	.strict();

export type RegisterFleetNodeInput = z.infer<typeof registerFleetNodeSchema>;

export const fleetHeartbeatPayloadSchema = z
	.object({
		nodeFingerprint: z.string().trim().min(8).max(128),
		clinicId: z.string().uuid().nullable().optional(),
		appVersion: z.string().trim().min(1).max(64),
		migrationHead: z.string().trim().min(1).max(160),
		osPlatform: z.string().trim().min(1).max(64),
		diskFreeMb: z.number().int().nonnegative().max(100_000_000),
		ramUsedMb: z.number().int().nonnegative().max(10_000_000).optional(),
		ramTotalMb: z.number().int().positive().max(10_000_000).optional(),
		uptimeSeconds: z.number().int().nonnegative().max(1_000_000_000).optional(),
		lastBackupAt: z.string().datetime({ offset: true }).nullable().optional(),
		lastRestoreDrillOk: z.boolean().nullable().optional(),
		fnExpiresAt: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.nullable()
			.optional(),
		dlqTotalCount: z.number().int().nonnegative().max(10_000_000).default(0),
		dlqBreakdown: z
			.record(z.string().max(64), z.number().int().nonnegative())
			.optional(),
		rollbackDetected: z.boolean().optional(),
		timestampMs: z.number().finite(),
		nonce: z.string().trim().min(8).max(128),
		signatureBase64Url: z
			.string()
			.trim()
			.regex(/^[A-Za-z0-9_-]{16,512}$/),
	})
	.strict();

export type FleetHeartbeatPayload = z.infer<typeof fleetHeartbeatPayloadSchema>;

export const fleetReleaseCheckQuerySchema = z
	.object({
		nodeFingerprint: z.string().trim().min(8).max(128),
		currentVersion: z.string().trim().min(1).max(64),
		channel: fleetReleaseChannelSchema.optional(),
	})
	.strict();

export type FleetReleaseCheckQuery = z.infer<
	typeof fleetReleaseCheckQuerySchema
>;

export const fleetReleaseCheckResponseSchema = z
	.object({
		nodeFingerprint: z.string(),
		releaseChannel: fleetReleaseChannelSchema,
		currentVersion: z.string(),
		targetVersion: z.string(),
		updateAvailable: z.boolean(),
		updateAllowed: z.boolean(),
		rolloutPercentage: z.number().int().min(0).max(100),
		inRolloutBucket: z.boolean(),
		killSwitchActive: z.boolean(),
		canaryRollbackRateBps: z.number().int().min(0).max(10000),
		reason: z.string(),
	})
	.strict();

export type FleetReleaseCheckResponse = z.infer<
	typeof fleetReleaseCheckResponseSchema
>;

export const triggerRestoreDrillBodySchema = z
	.object({
		archiveFileName: z.string().trim().min(1).max(260).optional(),
		verifyTempDbRestore: z.boolean().default(true),
		verifyMediaVaultSample: z.boolean().default(true),
	})
	.strict();

export type TriggerRestoreDrillBody = z.infer<
	typeof triggerRestoreDrillBodySchema
>;

export const drRestoreDrillRunDtoSchema = z
	.object({
		id: z.string().uuid(),
		organizationId: z.string().uuid(),
		backupFileName: z.string(),
		backupMigrationHead: z.string(),
		authTagVerified: z.boolean(),
		schemaParityVerified: z.boolean(),
		fkDagRestoreVerified: z.boolean(),
		mediaVaultSampledCount: z.number().int().nonnegative(),
		mediaVaultVerifiedCount: z.number().int().nonnegative(),
		restoredRowsTotal: z.number().int().nonnegative(),
		durationMs: z.number().int().nonnegative(),
		status: z.enum(["passed", "failed"]),
		failureSummary: z.string().nullable(),
		executedAt: z.string(),
	})
	.strict();

export type DrRestoreDrillRunDto = z.infer<typeof drRestoreDrillRunDtoSchema>;

// --- DENTE Open Ecosystem Platform: Scoped API Keys, Webhooks & BI Facts ---

export const OPEN_API_KEY_PREFIX = "dnt_live_";

export const OPEN_API_SCOPES = [
	"patients:read",
	"schedule:read",
	"schedule:write",
	"finance:read",
	// Право на легальные исходящие платёжные ссылки (эквайринг) через Open API.
	// Отдельно от finance:read: читать выручку и создавать ссылки на оплату —
	// разные операции с разной ценой ошибки.
	"finance:write",
	"analytics:read",
	"emr:read",
	// Управление подписками вебхуков Open Platform (маршруты /api/platform/webhooks*).
	"webhooks:manage",
] as const;

export const openApiScopeSchema = z.enum(OPEN_API_SCOPES);
export type OpenApiScope = z.infer<typeof openApiScopeSchema>;

export const createOrganizationApiKeySchema = z
	.object({
		name: z.string().trim().min(2).max(120),
		scopes: z.array(openApiScopeSchema).min(1).max(20),
		rateLimitRpm: z.number().int().min(1).max(10_000).default(120),
		allowClinicalDiagnoses: z.boolean().default(false),
		expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
	})
	.strict();

export type CreateOrganizationApiKeyInput = z.infer<
	typeof createOrganizationApiKeySchema
>;

export const organizationApiKeyDtoSchema = z
	.object({
		id: z.string().uuid(),
		organizationId: z.string().uuid(),
		name: z.string(),
		keyPrefix: z.string(),
		scopes: z.array(openApiScopeSchema),
		rateLimitRpm: z.number().int().positive(),
		allowClinicalDiagnoses: z.boolean(),
		expiresAt: z.string().nullable(),
		revokedAt: z.string().nullable(),
		lastUsedAt: z.string().nullable(),
		createdAt: z.string(),
	})
	.strict();

export type OrganizationApiKeyDto = z.infer<
	typeof organizationApiKeyDtoSchema
>;

export const OUTBOUND_WEBHOOK_EVENT_TYPES = [
	"appointment.created",
	"appointment.status_changed",
	"patient.created",
	"payment.completed",
	"payment.refunded",
	"treatment_plan.approved",
	"lead.stage_changed",
	"webhook.test",
] as const;

export const outboundWebhookEventTypeSchema = z.enum(
	OUTBOUND_WEBHOOK_EVENT_TYPES,
);
export type OutboundWebhookEventType = z.infer<
	typeof outboundWebhookEventTypeSchema
>;

export const OUTBOUND_WEBHOOK_DELIVERY_STATUSES = [
	"pending",
	"delivered",
	"retrying",
	"dead_letter",
] as const;

export const outboundWebhookDeliveryStatusSchema = z.enum(
	OUTBOUND_WEBHOOK_DELIVERY_STATUSES,
);
export type OutboundWebhookDeliveryStatus = z.infer<
	typeof outboundWebhookDeliveryStatusSchema
>;

export const OUTBOUND_WEBHOOK_RETRY_DELAYS_MS: readonly number[] = [
	60_000,
	300_000,
	1_800_000,
	7_200_000,
	43_200_000,
];

export function isDisallowedWebhookLiteralHost(hostname: string): boolean {
	const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (!host) return true;
	if (
		host === "localhost" ||
		host === "::1" ||
		host === "::" ||
		host === "0.0.0.0" ||
		host.endsWith(".local") ||
		host.endsWith(".internal") ||
		host.endsWith(".localhost")
	) {
		return true;
	}
	if (
		/^127\./.test(host) ||
		/^10\./.test(host) ||
		/^192\.168\./.test(host) ||
		/^169\.254\./.test(host) ||
		/^0\./.test(host)
	) {
		return true;
	}
	const rfc1918Match = host.match(/^172\.(\d{1,3})\./);
	if (rfc1918Match) {
		const second = Number(rfc1918Match[1]);
		if (second >= 16 && second <= 31) return true;
	}
	const cgnatMatch = host.match(/^100\.(\d{1,3})\./);
	if (cgnatMatch) {
		const second = Number(cgnatMatch[1]);
		if (second >= 64 && second <= 127) return true;
	}
	if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) {
		return true;
	}
	if (/^::ffff:/i.test(host)) {
		return true;
	}
	return false;
}

export function validateWebhookTargetUrlSyntax(
	rawUrl: string,
	requireHttps: boolean,
): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string } {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch (err: unknown) {
		console.warn("[v3b5] Invalid webhook target URL:", err);
		return { ok: false, reason: "Некорректный формат URL вебхука." };
	}

	if (parsed.username || parsed.password) {
		return {
			ok: false,
			reason: "URL вебхука не должен содержать учётные данные.",
		};
	}

	if (requireHttps) {
		if (parsed.protocol !== "https:") {
			return {
				ok: false,
				reason: "В рабочем режиме разрешены только HTTPS-адреса для вебхуков.",
			};
		}
	} else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return {
			ok: false,
			reason: "Поддерживаются только протоколы HTTP/HTTPS.",
		};
	}

	if (isDisallowedWebhookLiteralHost(parsed.hostname)) {
		return {
			ok: false,
			reason: "Указан запрещённый локальный или внутренний сетевой адрес.",
		};
	}

	return { ok: true, url: parsed };
}

export const createOutboundWebhookSchema = z
	.object({
		name: z.string().trim().min(2).max(120),
		targetUrl: z.string().trim().url().max(1000),
		eventTypes: z.array(outboundWebhookEventTypeSchema).min(1).max(32),
		allowClinicalDiagnoses: z.boolean().default(false),
		isActive: z.boolean().default(true),
	})
	.strict();

export type CreateOutboundWebhookInput = z.infer<
	typeof createOutboundWebhookSchema
>;

export const updateOutboundWebhookSchema = z
	.object({
		name: z.string().trim().min(2).max(120).optional(),
		targetUrl: z.string().trim().url().max(1000).optional(),
		eventTypes: z.array(outboundWebhookEventTypeSchema).min(1).max(32).optional(),
		allowClinicalDiagnoses: z.boolean().optional(),
		isActive: z.boolean().optional(),
		rotateSecret: z.boolean().optional(),
	})
	.strict();

export type UpdateOutboundWebhookInput = z.infer<
	typeof updateOutboundWebhookSchema
>;

export const outboundWebhookSubscriptionDtoSchema = z
	.object({
		id: z.string().uuid(),
		organizationId: z.string().uuid(),
		name: z.string(),
		targetUrl: z.string(),
		eventTypes: z.array(outboundWebhookEventTypeSchema),
		allowClinicalDiagnoses: z.boolean(),
		isActive: z.boolean(),
		consecutiveFailures: z.number().int().nonnegative(),
		disabledReason: z.string().nullable(),
		createdAt: z.string(),
	})
	.strict();

export type OutboundWebhookSubscriptionDto = z.infer<
	typeof outboundWebhookSubscriptionDtoSchema
>;

export const outboundWebhookDeliveryDtoSchema = z
	.object({
		id: z.string().uuid(),
		subscriptionId: z.string().uuid(),
		eventId: z.string().uuid(),
		eventType: outboundWebhookEventTypeSchema,
		status: outboundWebhookDeliveryStatusSchema,
		attemptCount: z.number().int().nonnegative(),
		lastHttpStatus: z.number().int().nullable(),
		lastError: z.string().nullable(),
		nextRetryAt: z.string().nullable(),
		deliveredAt: z.string().nullable(),
		createdAt: z.string(),
	})
	.strict();

export type OutboundWebhookDeliveryDto = z.infer<
	typeof outboundWebhookDeliveryDtoSchema
>;

export const biFactsQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).default(50),
		cursorUpdatedAt: z.string().datetime({ offset: true }).optional(),
		cursorId: z.string().uuid().optional(),
		fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	})
	.strict();

export type BiFactsQuery = z.infer<typeof biFactsQuerySchema>;

export const biVisitFactSchema = z
	.object({
		visitId: z.string().uuid(),
		organizationId: z.string().uuid(),
		patientId: z.string().uuid(),
		appointmentId: z.string().uuid().nullable(),
		status: z.string(),
		diagnosis: z.string().nullable().optional(),
		signedAt: z.string().nullable(),
		updatedAt: z.string(),
		createdAt: z.string(),
	})
	.strict();

export type BiVisitFact = z.infer<typeof biVisitFactSchema>;

export const biPaymentFactSchema = z
	.object({
		paymentId: z.string().uuid(),
		organizationId: z.string().uuid(),
		clinicId: z.string().uuid().nullable(),
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable(),
		invoiceId: z.string().uuid().nullable(),
		amountKopecks: z.number().int(),
		method: z.string(),
		status: z.string(),
		paidAt: z.string(),
		updatedAt: z.string(),
	})
	.strict();

export type BiPaymentFact = z.infer<typeof biPaymentFactSchema>;

export const biUnitEconomicsFactSchema = z
	.object({
		visitId: z.string().uuid(),
		organizationId: z.string().uuid(),
		clinicId: z.string().uuid().nullable(),
		doctorUserId: z.string().uuid().nullable(),
		chairId: z.string().uuid().nullable(),
		serviceDate: z.string(),
		chairMinutes: z.number().int().nonnegative(),
		grossBilledKopecks: z.number().int(),
		discountKopecks: z.number().int(),
		netPaidKopecks: z.number().int(),
		materialsBomKopecks: z.number().int(),
		implantsLotKopecks: z.number().int(),
		labCostKopecks: z.number().int(),
		acquiringFeeKopecks: z.number().int(),
		estimatedTaxKopecks: z.number().int(),
		payrollCostKopecks: z.number().int(),
		netContributionKopecks: z.number().int(),
		marginBps: z.number().int(),
		recomputedAt: z.string(),
	})
	.strict();

export type BiUnitEconomicsFact = z.infer<typeof biUnitEconomicsFactSchema>;
