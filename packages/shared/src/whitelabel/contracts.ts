import { z } from "zod";

export const CLINIC_SLUG_REGEX = /^[a-z][a-z0-9_-]{1,40}$/;
export const ANDROID_PACKAGE_ID_REGEX = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
export const DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR = "#0F766E";
export const DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR = "#F8FAFC";

export function isSafePublicHttpsUrl(rawUrl: string): boolean {
	if (typeof URL.canParse === "function" && !URL.canParse(rawUrl)) {
		return false;
	}
	if (!/^https:\/\//i.test(rawUrl.trim())) {
		return false;
	}
	const parsed = new URL(rawUrl);
	if (parsed.protocol !== "https:") return false;
	const host = parsed.hostname.toLowerCase();
	if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
		return false;
	}
	if (host.startsWith("[") || host.includes(":")) {
		// Reject IPv6 literals for WebPush endpoints
		return false;
	}
	const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (ipv4Match) {
		const a = Number(ipv4Match[1]);
		const b = Number(ipv4Match[2]);
		if (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			(a === 100 && b >= 64 && b <= 127)
		) {
			return false;
		}
	}
	return true;
}

export function isSafeRelativePortalUrl(rawUrl: string): boolean {
	return rawUrl.startsWith("/") && !rawUrl.startsWith("//") && !rawUrl.includes("\\");
}

export const ApkBuildStatusSchema = z.enum([
	"not_built",
	"queued",
	"building",
	"ready",
	"failed",
	"signing_key_missing",
]);
export type ApkBuildStatus = z.infer<typeof ApkBuildStatusSchema>;

export const PushPlatformSchema = z.enum(["webpush", "fcm", "rustore"]);
export type PushPlatform = z.infer<typeof PushPlatformSchema>;

export const ClinicMobileAppConfigSchema = z.object({
	id: z.string().uuid().optional(),
	organizationId: z.string().uuid(),
	clinicSlug: z.string().regex(CLINIC_SLUG_REGEX),
	appName: z.string().min(2).max(40),
	shortName: z.string().min(2).max(16),
	themeColor: z.string().regex(HEX_COLOR_REGEX).default(DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR),
	backgroundColor: z.string().regex(HEX_COLOR_REGEX).default(DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR),
	iconSourceStorageKey: z.string().min(1).max(512).nullable().optional(),
	iconsGeneratedAt: z.string().datetime().nullable().optional(),
	manifestVersion: z.number().int().min(1).default(1),
	androidPackageId: z.string().regex(ANDROID_PACKAGE_ID_REGEX).nullable().optional(),
	rustoreUrl: z.string().url().max(512).nullable().optional(),
	apkBuildStatus: ApkBuildStatusSchema.default("not_built"),
	apkVersionCode: z.number().int().min(1).default(1),
	apkVersionName: z.string().min(1).max(32).default("1.0.0"),
	apkArtifactKey: z.string().max(512).nullable().optional(),
	apkSha256: z.string().length(64).nullable().optional(),
	apkLastError: z.string().max(500).nullable().optional(),
	hasSigningKeystore: z.boolean().default(false),
	vapidPublicKey: z.string().min(20).max(256).nullable().optional(),
	isEnabled: z.boolean().default(true),
}).strict();
export type ClinicMobileAppConfig = z.infer<typeof ClinicMobileAppConfigSchema>;

export const ClinicMobileAppUpsertInputSchema = z.object({
	clinicSlug: z.string().regex(CLINIC_SLUG_REGEX).optional(),
	appName: z.string().min(2).max(40),
	shortName: z.string().min(2).max(16),
	themeColor: z.string().regex(HEX_COLOR_REGEX).default(DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR),
	backgroundColor: z.string().regex(HEX_COLOR_REGEX).default(DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR),
	iconSourceBase64: z.string().max(4_000_000).optional(),
	androidPackageId: z.string().regex(ANDROID_PACKAGE_ID_REGEX).nullable().optional(),
	rustoreUrl: z.string().url().max(512).nullable().optional(),
	isEnabled: z.boolean().default(true),
}).strict();
export type ClinicMobileAppUpsertInput = z.infer<typeof ClinicMobileAppUpsertInputSchema>;

export const WebAppManifestIconSchema = z.object({
	src: z.string().min(1),
	sizes: z.string().min(1),
	type: z.literal("image/png"),
	purpose: z.enum(["any", "maskable"]),
}).strict();

export const WebAppManifestShortcutSchema = z.object({
	name: z.string().min(1).max(60),
	short_name: z.string().min(1).max(24).optional(),
	url: z.string().min(1),
}).strict();

export const BCP47_LOCALE_REGEX = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export const WebAppManifestSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1).max(60),
	short_name: z.string().min(1).max(20),
	description: z.string().min(1).max(200),
	start_url: z.string().min(1),
	scope: z.string().min(1),
	display: z.literal("standalone"),
	orientation: z.literal("portrait-primary"),
	background_color: z.string().regex(HEX_COLOR_REGEX),
	theme_color: z.string().regex(HEX_COLOR_REGEX),
	lang: z.string().trim().min(2).max(20).regex(BCP47_LOCALE_REGEX),
	dir: z.enum(["ltr", "rtl"]),
	icons: z.array(WebAppManifestIconSchema).min(1),
	shortcuts: z.array(WebAppManifestShortcutSchema).max(4),
}).strict();
export type WebAppManifest = z.infer<typeof WebAppManifestSchema>;

export const PushSubscribeInputSchema = z
	.object({
		endpoint: z
			.string()
			.url()
			.max(1024)
			.refine(isSafePublicHttpsUrl, {
				message: "Push endpoint должен использовать публичный HTTPS-адрес.",
			})
			.optional(),
		p256dh: z.string().min(16).max(512).optional(),
		auth: z.string().min(8).max(256).optional(),
		fcmToken: z.string().min(16).max(1024).optional(),
		platform: PushPlatformSchema.default("webpush"),
		userAgent: z.string().max(256).optional(),
	})
	.strict()
	.refine(
		(val) =>
			(val.platform === "webpush" && Boolean(val.endpoint && val.p256dh && val.auth)) ||
			((val.platform === "fcm" || val.platform === "rustore") && Boolean(val.fcmToken)),
		{
			message: "Требуются корректные реквизиты push-подписки.",
		},
	);
export type PushSubscribeInput = z.infer<typeof PushSubscribeInputSchema>;

export const PushUnsubscribeInputSchema = z.object({
	endpoint: z.string().url().max(1024).optional(),
	fcmToken: z.string().min(16).max(1024).optional(),
}).strict();
export type PushUnsubscribeInput = z.infer<typeof PushUnsubscribeInputSchema>;

export const PushNotificationTriggerSchema = z.object({
	title: z.string().min(1).max(80),
	body: z.string().min(1).max(180),
	url: z.string().min(1).max(256).refine(isSafeRelativePortalUrl, {
		message: "URL уведомления должен быть относительным.",
	}),
	tag: z.string().min(1).max(64).optional(),
}).strict();
export type PushNotificationTrigger = z.infer<typeof PushNotificationTriggerSchema>;

export const DemoEphemeralSessionSchema = z.object({
	sessionId: z.string().min(8).max(128),
	preset: z.enum(["solo_doctor", "multi_chair_clinic"]).default("solo_doctor"),
	clinicName: z.string().min(2).max(120),
	createdAt: z.string().datetime(),
	expiresAt: z.string().datetime(),
	ttlSeconds: z.number().int().min(60).max(7200),
	aiCallsUsed: z.number().int().min(0),
	aiCallsLimit: z.number().int().min(1),
	phiExportBlocked: z.literal(true),
	realSmsAndKktBlocked: z.literal(true),
}).strict();
export type DemoEphemeralSession = z.infer<typeof DemoEphemeralSessionSchema>;

export const SaasPlanCodeSchema = z.enum(["solo", "clinic", "network"]);
export type SaasPlanCode = z.infer<typeof SaasPlanCodeSchema>;

export const SaasCheckoutMethodSchema = z.enum(["sbp", "yookassa", "invoice_inn", "trade_in"]);
export type SaasCheckoutMethod = z.infer<typeof SaasCheckoutMethodSchema>;

export const SaasCheckoutCreateInputSchema = z.object({
	clinicName: z.string().min(2).max(160),
	inn: z.string().regex(/^\d{10}(\d{2})?$/),
	contactEmail: z.string().email().max(160),
	contactPhone: z.string().min(7).max(32),
	planCode: SaasPlanCodeSchema,
	chairsCount: z.number().int().min(1).max(200),
	months: z.number().int().min(1).max(36).default(12),
	paymentMethod: SaasCheckoutMethodSchema,
	referralCode: z.string().max(64).optional(),
	tradeInSourceCrm: z.string().max(80).optional(),
	tradeInProofRef: z.string().max(256).optional(),
	dpaAccepted: z.literal(true),
	dpaVersion: z.string().min(1).max(32).default("152fz-art6-2026.1"),
}).strict();
export type SaasCheckoutCreateInput = z.infer<typeof SaasCheckoutCreateInputSchema>;

export const SaasCheckoutOrderSchema = z.object({
	orderId: z.string().uuid(),
	tenantId: z.string().uuid(),
	clinicName: z.string(),
	inn: z.string(),
	planCode: SaasPlanCodeSchema,
	chairsCount: z.number().int().min(1),
	months: z.number().int().min(1),
	paymentMethod: SaasCheckoutMethodSchema,
	grossAmountKopecks: z.number().int().nonnegative(),
	tradeInDiscountKopecks: z.number().int().nonnegative(),
	netAmountKopecks: z.number().int().nonnegative(),
	partnerRewardKopecks: z.number().int().nonnegative(),
	status: z.enum(["pending_payment", "paid", "failed", "refunded"]),
	paymentUrl: z.string().nullable().optional(),
	invoiceNumber: z.string().nullable().optional(),
	licenseToken: z.string().nullable().optional(),
	createdAt: z.string().datetime(),
	paidAt: z.string().datetime().nullable().optional(),
}).strict();
export type SaasCheckoutOrder = z.infer<typeof SaasCheckoutOrderSchema>;

export const MigrationSourceBundleRoleSchema = z.enum([
	"primary_mis",
	"secondary_crm",
	"excel_pricelist",
	"accounting_1c",
]);
export type MigrationSourceBundleRole = z.infer<typeof MigrationSourceBundleRoleSchema>;

export const MigrationDualSourceMergeInputSchema = z.object({
	secondaryBundleId: z.string().uuid(),
	secondarySourceType: MigrationSourceBundleRoleSchema.default("secondary_crm"),
	autoLinkFamilyThresholdBirthYearDiff: z.number().int().min(10).max(40).default(15),
}).strict();
export type MigrationDualSourceMergeInput = z.infer<typeof MigrationDualSourceMergeInputSchema>;

export const MigrationSourceMergeSummarySchema = z.object({
	mergeId: z.string().uuid(),
	primaryBundleId: z.string().uuid(),
	secondaryBundleId: z.string().uuid(),
	secondarySourceType: MigrationSourceBundleRoleSchema,
	matchedExactPhoneCount: z.number().int().nonnegative(),
	matchedFuzzyNameBirthdateCount: z.number().int().nonnegative(),
	familyCollisionGuardedCount: z.number().int().nonnegative(),
	sharedPhoneQuarantinedCount: z.number().int().nonnegative(),
	queuedForManualReviewCount: z.number().int().nonnegative(),
	newPatientsCreatedCount: z.number().int().nonnegative(),
	status: z.enum(["completed", "completed_with_warnings", "failed"]),
}).strict();
export type MigrationSourceMergeSummary = z.infer<typeof MigrationSourceMergeSummarySchema>;

export const MediaBackfillModeSchema = z.enum(["hot_14d_only", "night_window", "continuous_throttled"]);
export type MediaBackfillMode = z.infer<typeof MediaBackfillModeSchema>;

export const MediaBackfillStatusSchema = z.enum([
	"queued",
	"running_hot",
	"running_cold",
	"paused_business_hours",
	"paused_manual",
	"completed",
	"failed",
]);
export type MediaBackfillStatus = z.infer<typeof MediaBackfillStatusSchema>;

export const MigrationMediaBackfillCreateInputSchema = z.object({
	mode: MediaBackfillModeSchema.default("night_window"),
	hotWindowDays: z.number().int().min(1).max(60).default(14),
	nightWindowStartHour: z.number().int().min(0).max(23).default(22),
	nightWindowEndHour: z.number().int().min(0).max(23).default(7),
	maxThroughputKbps: z.number().int().min(256).max(500_000).default(4096),
}).strict();
export type MigrationMediaBackfillCreateInput = z.infer<typeof MigrationMediaBackfillCreateInputSchema>;

export const TrojanAuditCaseEvidenceSchema = z.object({
	patientIdMasked: z.string(),
	category: z.enum([
		"orphan_completed_work",
		"uncollected_plan",
		"unclosed_advance",
		"unbilled_consumable_delta",
		"phantom_appointment_gap",
	]),
	amountKopecks: z.number().int().nonnegative(),
	occurredAt: z.string().nullable(),
	summary: z.string(),
}).strict();
export type TrojanAuditCaseEvidence = z.infer<typeof TrojanAuditCaseEvidenceSchema>;

export const TrojanRevenueAuditReportSchema = z.object({
	reportId: z.string().uuid(),
	bundleId: z.string().uuid(),
	orphanCompletedWorkKopecks: z.number().int().nonnegative(),
	uncollectedPlansKopecks: z.number().int().nonnegative(),
	unclosedAdvancesKopecks: z.number().int().nonnegative(),
	unbilledConsumablesDeltaKopecks: z.number().int().nonnegative(),
	phantomAppointmentsDeltaKopecks: z.number().int().nonnegative(),
	totalFrozenRevenueKopecks: z.number().int().nonnegative(),
	topCases: z.array(TrojanAuditCaseEvidenceSchema).max(10),
	dataCompletenessWarnings: z.array(z.string()),
	anonymizedExportOnly: z.literal(true),
	generatedAt: z.string().datetime(),
}).strict();
export type TrojanRevenueAuditReport = z.infer<typeof TrojanRevenueAuditReportSchema>;
