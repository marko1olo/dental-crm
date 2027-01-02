import {
	canonicalizeLicensePayload,
	DEFAULT_LICENSE_GRACE_PERIOD_DAYS,
	denteV2StoredEnvelopeSchema,
	type EvaluatedLicenseState,
	type LicensePlanTier,
	type LicenseSubscriptionStatus,
	sha256Hex,
	signedOfflineLicenseCertificateSchema,
	type StoredOfflineLicenseRecord,
	type UpsertSubscriptionBody,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import type { TenantDb } from "../../db/client.js";
import {
	organizationSubscriptions,
	type OrganizationSubscriptionRow,
} from "../../db/schema.js";
import {
	verifyDenteV2LicenseToken,
	verifyOfflineLicenseCertificate,
} from "./ed25519LicenseCrypto.js";

const MS_PER_DAY = 86_400_000;

export class LicenseServiceError extends Error {
	constructor(
		public readonly statusCode: 400 | 403 | 404,
		public readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "LicenseServiceError";
	}
}

export interface LicensingEvaluationOptions {
	readonly now?: Date | undefined;
	readonly publicKeysByKid?: ReadonlyMap<string, string> | undefined;
}

function normalizeFeatures(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter((item): item is string => typeof item === "string");
}

function evaluateTiming(params: {
	expiresAt: Date | null;
	gracePeriodDays: number;
	now: Date;
	hasCertificateOrPaidPlan: boolean;
}): {
	status: LicenseSubscriptionStatus;
	graceEndsAt: Date | null;
	daysRemaining: number;
	graceDaysRemaining: number;
	softBannerRequired: boolean;
	bannerMessageRu: string | null;
} {
	const graceDays = Math.max(0, Math.min(90, Math.trunc(params.gracePeriodDays)));
	if (!params.expiresAt) {
		return {
			status: params.hasCertificateOrPaidPlan ? "active" : "trial",
			graceEndsAt: null,
			daysRemaining: 0,
			graceDaysRemaining: graceDays,
			softBannerRequired: false,
			bannerMessageRu: null,
		};
	}

	const nowMs = params.now.getTime();
	const expMs = params.expiresAt.getTime();
	const graceEndsAt = new Date(expMs + graceDays * MS_PER_DAY);
	const graceEndMs = graceEndsAt.getTime();

	if (nowMs <= expMs) {
		const daysRemaining = Math.max(1, Math.ceil((expMs - nowMs) / MS_PER_DAY));
		return {
			status: "active",
			graceEndsAt,
			daysRemaining,
			graceDaysRemaining: graceDays,
			softBannerRequired: false,
			bannerMessageRu: null,
		};
	}

	if (nowMs <= graceEndMs) {
		const graceDaysRemaining = Math.max(
			1,
			Math.ceil((graceEndMs - nowMs) / MS_PER_DAY),
		);
		return {
			status: "grace_period",
			graceEndsAt,
			daysRemaining: 0,
			graceDaysRemaining,
			softBannerRequired: true,
			bannerMessageRu: `Срок действия лицензии истёк. Действует офлайн льготный период (${graceDaysRemaining} дн.). Работа врачей с медкартами и касса полностью доступны.`,
		};
	}

	return {
		status: "expired_soft_warning",
		graceEndsAt,
		daysRemaining: 0,
		graceDaysRemaining: 0,
		softBannerRequired: true,
		bannerMessageRu:
			"Льготный период лицензии завершён. Медкарты приёма, дневники и касса работают без блокировок; облачная синхронизация и облачный ИИ приостановлены до продления.",
	};
}

function buildStateFromRow(
	orgId: string,
	row: OrganizationSubscriptionRow | undefined,
	options: LicensingEvaluationOptions,
): EvaluatedLicenseState {
	const now = options.now ?? new Date();

	if (!row) {
		return {
			organizationId: orgId,
			status: "trial",
			planTier: "small_clinic",
			isOfflineVerified: false,
			signatureValid: false,
			licenseId: null,
			keyId: null,
			issuedAt: null,
			expiresAt: null,
			graceEndsAt: null,
			daysRemaining: 0,
			graceDaysRemaining: DEFAULT_LICENSE_GRACE_PERIOD_DAYS,
			maxChairs: 3,
			maxStaff: 15,
			monthlyAiTokenQuota: null,
			features: [],
			monthlyPriceKopecks: 0,
			canReadClinical: true,
			canWriteClinical: true,
			canCheckoutCashbox: true,
			cloudSyncEnabled: true,
			aiCloudEnabled: true,
			softBannerRequired: false,
			bannerMessageRu: null,
			evaluatedAt: now.toISOString(),
		};
	}

	let isOfflineVerified = false;
	let signatureValid = false;
	let invalidSignatureDetected = false;
	let planTier: LicensePlanTier = row.planTier;
	let maxChairs = row.maxChairs;
	let maxStaff = row.maxStaff;
	let monthlyAiTokenQuota: number | null = null;
	let features = normalizeFeatures(row.featuresJson);
	let licenseId = row.licenseId ?? null;
	let keyId = row.signingKeyId ?? null;
	let issuedAt = row.issuedAt ?? null;
	let expiresAt = row.expiresAt ?? null;
	let gracePeriodDays = row.gracePeriodDays;

	if (row.offlineCertificateJson) {
		const parsedV2Envelope = denteV2StoredEnvelopeSchema.safeParse(
			row.offlineCertificateJson,
		);
		if (parsedV2Envelope.success) {
			const v2Res = verifyDenteV2LicenseToken(parsedV2Envelope.data.token, {
				publicKeysByKid: options.publicKeysByKid,
				now,
				expectedOrganizationId: orgId,
			});
			const envelopeMatchesSigned =
				v2Res.valid &&
				canonicalizeLicensePayload(v2Res.mappedPayload) ===
					canonicalizeLicensePayload(parsedV2Envelope.data.payload);
			signatureValid = envelopeMatchesSigned;
			isOfflineVerified = envelopeMatchesSigned;

			if (v2Res.valid && envelopeMatchesSigned) {
				const payload = v2Res.mappedPayload;
				planTier = payload.planTier;
				maxChairs = payload.maxChairs;
				maxStaff = payload.maxStaff;
				monthlyAiTokenQuota = payload.monthlyAiTokenQuota ?? null;
				features = [...payload.features];
				licenseId = payload.licenseId;
				keyId = payload.keyId;
				issuedAt = new Date(payload.issuedAt);
				expiresAt = new Date(payload.expiresAt);
				gracePeriodDays = payload.gracePeriodDays;
			} else {
				invalidSignatureDetected = true;
			}
		} else {
			const parsedCert = signedOfflineLicenseCertificateSchema.safeParse(
				row.offlineCertificateJson,
			);
			if (parsedCert.success && parsedCert.data.payload.organizationId === orgId) {
				const verifyRes = verifyOfflineLicenseCertificate(parsedCert.data, {
					publicKeysByKid: options.publicKeysByKid,
				});
				signatureValid = verifyRes.valid;
				isOfflineVerified = verifyRes.valid;

				if (verifyRes.valid) {
					const payload = parsedCert.data.payload;
					planTier = payload.planTier;
					maxChairs = payload.maxChairs;
					maxStaff = payload.maxStaff;
					monthlyAiTokenQuota = payload.monthlyAiTokenQuota ?? null;
					features = [...payload.features];
					licenseId = payload.licenseId;
					keyId = payload.keyId;
					issuedAt = new Date(payload.issuedAt);
					expiresAt = new Date(payload.expiresAt);
					gracePeriodDays = payload.gracePeriodDays;
				} else {
					// GOV-P0-1: Fail-closed — подделанный сертификат не может повышать привилегии или включать cloud-флаги
					invalidSignatureDetected = true;
				}
			} else {
				invalidSignatureDetected = true;
			}
		}
	}

	const timing = evaluateTiming({
		expiresAt,
		gracePeriodDays,
		now,
		hasCertificateOrPaidPlan: Boolean(
			(row.offlineCertificateJson && signatureValid) || row.expiresAt,
		),
	});

	const cloudAllowed =
		!invalidSignatureDetected &&
		(timing.status === "active" ||
			timing.status === "trial" ||
			timing.status === "grace_period");

	return {
		organizationId: orgId,
		status: timing.status,
		planTier,
		isOfflineVerified,
		signatureValid,
		licenseId,
		keyId,
		issuedAt: issuedAt ? issuedAt.toISOString() : null,
		expiresAt: expiresAt ? expiresAt.toISOString() : null,
		graceEndsAt: timing.graceEndsAt ? timing.graceEndsAt.toISOString() : null,
		daysRemaining: timing.daysRemaining,
		graceDaysRemaining: timing.graceDaysRemaining,
		maxChairs,
		maxStaff,
		monthlyAiTokenQuota,
		features,
		monthlyPriceKopecks: requireSafeKopecksNumber(
			row.monthlyPriceKopecks,
			"monthlyPriceKopecks",
		),
		canReadClinical: true,
		canWriteClinical: true,
		canCheckoutCashbox: true,
		cloudSyncEnabled: cloudAllowed,
		aiCloudEnabled: cloudAllowed && features.includes("ai_cloud"),
		softBannerRequired: timing.softBannerRequired,
		bannerMessageRu: timing.bannerMessageRu,
		evaluatedAt: now.toISOString(),
	};
}

/**
 * Читает и вычисляет состояние лицензии организации (READ ONLY).
 */
export async function evaluateOrganizationLicense(
	tx: TenantDb,
	organizationId: string,
	options: LicensingEvaluationOptions = {},
): Promise<EvaluatedLicenseState> {
	const [row] = await tx
		.select()
		.from(organizationSubscriptions)
		.where(eq(organizationSubscriptions.organizationId, organizationId))
		.limit(1);

	return buildStateFromRow(organizationId, row, options);
}

/**
 * Проверяет и активирует офлайн-сертификат Ed25519 для организации.
 */
export async function activateOfflineLicenseCertificate(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	rawCertificate: unknown,
	options: LicensingEvaluationOptions = {},
): Promise<EvaluatedLicenseState> {
	const now = options.now ?? new Date();
	let payload;
	let storedRecord: StoredOfflineLicenseRecord;
	let certHash: string;

	if (typeof rawCertificate === "string") {
		const v2Res = verifyDenteV2LicenseToken(rawCertificate, {
			publicKeysByKid: options.publicKeysByKid,
			now,
			expectedOrganizationId: organizationId,
		});
		if (!v2Res.valid) {
			if (v2Res.reason === "LicenseTenantMismatch") {
				throw new LicenseServiceError(403, "LicenseTenantMismatch", v2Res.message);
			}
			if (v2Res.reason === "UnsupportedLicenseVersion") {
				throw new LicenseServiceError(400, "UnsupportedLicenseVersion", v2Res.message);
			}
			if (v2Res.reason === "MalformedCertificate") {
				throw new LicenseServiceError(400, "InvalidLicenseFormat", v2Res.message);
			}
			throw new LicenseServiceError(400, "InvalidLicenseSignature", v2Res.message);
		}
		payload = v2Res.mappedPayload;
		storedRecord = {
			format: "DENTE2",
			token: rawCertificate.trim(),
			payload,
		};
		certHash = sha256Hex(rawCertificate.trim());
	} else {
		const parsed = signedOfflineLicenseCertificateSchema.safeParse(rawCertificate);
		if (!parsed.success) {
			throw new LicenseServiceError(
				400,
				"InvalidLicenseFormat",
				parsed.error.issues[0]?.message ??
					"Некорректный формат офлайн-сертификата лицензии.",
			);
		}

		const cert = parsed.data;
		if (cert.payload.organizationId !== organizationId) {
			throw new LicenseServiceError(
				403,
				"LicenseTenantMismatch",
				"Сертификат лицензии выдан для другой клиники.",
			);
		}

		const verification = verifyOfflineLicenseCertificate(cert, {
			publicKeysByKid: options.publicKeysByKid,
		});
		if (!verification.valid) {
			throw new LicenseServiceError(
				400,
				"InvalidLicenseSignature",
				verification.message,
			);
		}

		payload = cert.payload;
		storedRecord = cert;
		certHash = sha256Hex(
			JSON.stringify({
				algorithm: cert.algorithm,
				payload: canonicalizeLicensePayload(cert.payload),
				signatureBase64Url: cert.signatureBase64Url,
			}),
		);
	}

	const issuedAt = new Date(payload.issuedAt);
	const expiresAt = new Date(payload.expiresAt);
	const timing = evaluateTiming({
		expiresAt,
		gracePeriodDays: payload.gracePeriodDays,
		now,
		hasCertificateOrPaidPlan: true,
	});

	const [upserted] = await tx
		.insert(organizationSubscriptions)
		.values({
			organizationId,
			planTier: payload.planTier,
			status: timing.status,
			licenseId: payload.licenseId,
			signingKeyId: payload.keyId,
			maxChairs: payload.maxChairs,
			maxStaff: payload.maxStaff,
			featuresJson: [...payload.features],
			issuedAt,
			expiresAt,
			gracePeriodDays: payload.gracePeriodDays,
			graceEndsAt: timing.graceEndsAt,
			lastVerifiedAt: now,
			offlineCertificateJson: storedRecord,
			certificateSha256: certHash,
			updatedByUserId: userId,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: organizationSubscriptions.organizationId,
			set: {
				planTier: payload.planTier,
				status: timing.status,
				licenseId: payload.licenseId,
				signingKeyId: payload.keyId,
				maxChairs: payload.maxChairs,
				maxStaff: payload.maxStaff,
				featuresJson: [...payload.features],
				issuedAt,
				expiresAt,
				gracePeriodDays: payload.gracePeriodDays,
				graceEndsAt: timing.graceEndsAt,
				lastVerifiedAt: now,
				offlineCertificateJson: storedRecord,
				certificateSha256: certHash,
				updatedByUserId: userId,
				updatedAt: now,
			},
		})
		.returning();

	return buildStateFromRow(organizationId, upserted, options);
}

/**
 * Обновляет параметры подписки организации (все деньги строго в *Kopecks BIGINT).
 */
export async function upsertOrganizationSubscription(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	input: UpsertSubscriptionBody,
	options: LicensingEvaluationOptions = {},
): Promise<EvaluatedLicenseState> {
	// GOV-P0-2: защита от вырождения лимитов или нулевой стоимости платного тарифа вне Control Plane
	if (input.monthlyPriceKopecks < 0 || !Number.isInteger(input.monthlyPriceKopecks)) {
		throw new LicenseServiceError(
			400,
			"InvalidSubscriptionPrice",
			"Стоимость подписки должна быть неотрицательным целым числом в копейках.",
		);
	}
	if (input.maxChairs < 1 || input.maxChairs > 500 || input.maxStaff < 1 || input.maxStaff > 5000) {
		throw new LicenseServiceError(
			400,
			"InvalidSubscriptionLimits",
			"Лимиты кресел и сотрудников выходят за допустимый диапазон.",
		);
	}
	const now = options.now ?? new Date();
	const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
	const gracePeriodDays =
		input.gracePeriodDays ?? DEFAULT_LICENSE_GRACE_PERIOD_DAYS;
	const lastOnlineSyncAt = input.lastOnlineSyncAt
		? new Date(input.lastOnlineSyncAt)
		: null;
	const timing = evaluateTiming({
		expiresAt,
		gracePeriodDays,
		now,
		hasCertificateOrPaidPlan: Boolean(expiresAt || input.monthlyPriceKopecks > 0),
	});

	const [upserted] = await tx
		.insert(organizationSubscriptions)
		.values({
			organizationId,
			planTier: input.planTier,
			status: timing.status,
			maxChairs: input.maxChairs,
			maxStaff: input.maxStaff,
			featuresJson: input.features ?? [],
			monthlyPriceKopecks: BigInt(input.monthlyPriceKopecks),
			expiresAt,
			gracePeriodDays,
			graceEndsAt: timing.graceEndsAt,
			lastOnlineSyncAt,
			updatedByUserId: userId,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: organizationSubscriptions.organizationId,
			set: {
				planTier: input.planTier,
				status: timing.status,
				licenseId: null,
				signingKeyId: null,
				issuedAt: null,
				offlineCertificateJson: null,
				certificateSha256: null,
				maxChairs: input.maxChairs,
				maxStaff: input.maxStaff,
				...(input.features !== undefined
					? { featuresJson: input.features }
					: {}),
				monthlyPriceKopecks: BigInt(input.monthlyPriceKopecks),
				expiresAt,
				gracePeriodDays,
				graceEndsAt: timing.graceEndsAt,
				lastOnlineSyncAt,
				updatedByUserId: userId,
				updatedAt: now,
			},
		})
		.returning();

	return buildStateFromRow(organizationId, upserted, options);
}
