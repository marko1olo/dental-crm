import { and, eq, sql } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { type TenantDb, withSuperuserBypass, withTenantReadCtx } from "../db/rls.js";
import { organizations, systemBackgroundJobs, users } from "../db/schema.js";
import {
	listPublicRouteIndexEntries,
	resolvePublicRouteIndex,
} from "./publicRouteIndex.js";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PublicTokenResolutionResult =
	| { readonly status: "found"; readonly organizationId: string }
	| { readonly status: "not_found" }
	| { readonly status: "ambiguous" };

export type PublicTokenResourceKind =
	| "budget_token"
	| "warranty_certificate"
	| "lab_order_token"
	| "appointment_action_code"
	| "photo_bridge_session"
	| "patient_id"
	| "sber_order"
	| "sbp_operation"
	| "medflex_clinic"
	| "max_bot"
	| "whatsapp_verify_token"
	| "whatsapp_phone_number_id"
	| "dicom_ae"
	| "single_org_fallback";

function isValidUuid(value: string): boolean {
	return UUID_REGEX.test(value.trim());
}

/**
 * Чтение глобальных не-RLS справочников (`clinical_teeth_catalog`, `tooth_defects_catalog`,
 * `mkb_categories`, `outpatient_templates`) в READ ONLY транзакции на `dbRaw` БЕЗ `app.superuser_bypass`.
 */
export async function withGlobalCatalogReadTx<T>(
	callback: (tx: TenantDb) => Promise<T>,
): Promise<T> {
	return dbRaw.transaction(async (tx) => callback(tx), {
		isolationLevel: "read committed",
		accessMode: "read only",
	});
}

/**
 * Единственная дверь кросс-тенантного чтения для системной инфры (ROT-026):
 * очередь задач, итератор тенантов, watchdog, идемпотентность, миграционные
 * прогоны и прочие фоновые воркеры, которым нужен глобальный обзор.
 * Bypass живёт только здесь; вызывающие получают тот же tx-контракт.
 * Записи чужих тенантов этим не разрешены: RLS `WITH CHECK` bypass не имеет.
 */
export async function withCrossTenantInfra<T>(
	callback: (tx: TenantDb) => Promise<T>,
): Promise<T> {
	return withSuperuserBypass(callback);
}

/**
 * Атомарно берёт `pg_advisory_xact_lock('dente_setup_init_lock')` в текущей транзакции
 * и проверяет, существует ли хотя бы одна организация (0 ПДн, 1 колонка `id`).
 * Вызывается внутри `withTenantWriteCtx` при первичной инициализации против TOCTOU-гонки.
 */
export async function checkAnyOrganizationExistsUnderSetupLockInTx(
	tx: TenantDb,
): Promise<boolean> {
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext('dente_setup_init_lock'))`,
	);
	return withCrossTenantInfra(async (bypassTx) => {
		const existing = await bypassTx
			.select({ id: organizations.id })
			.from(organizations)
			.limit(1);
		return existing.length > 0;
	});
}

/**
 * Атомарно берёт `pg_advisory_xact_lock('register:<loginId>')` в текущей транзакции
 * и проверяет занятость `loginId` в `organizations` / `email` в `users` (0 ПДн).
 * Вызывается внутри `withTenantWriteCtx` при регистрации новой клиники против TOCTOU-гонки.
 */
export async function findRegistrationDuplicateUnderLockInTx(
	tx: TenantDb,
	loginId: string,
): Promise<"organization" | "user" | null> {
	const normalized = loginId.toLowerCase().trim();
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext(${`register:${normalized}`}))`,
	);
	return withCrossTenantInfra(async (bypassTx) => {
		const existingOrg = await bypassTx
			.select({ id: organizations.id })
			.from(organizations)
			.where(sql`lower(trim(${organizations.loginId})) = ${normalized}`)
			.limit(1);
		if (existingOrg.length > 0) return "organization";
		const existingUser = await bypassTx
			.select({ id: users.id })
			.from(users)
			.where(sql`lower(trim(${users.email})) = ${normalized}`)
			.limit(1);
		if (existingUser.length > 0) return "user";
		return null;
	});
}

/**
 * Проверяет существование организации по её UUID строго под `withTenantReadCtx` (0 bypass).
 */
export async function organizationExistsInTenantCtx(
	rawOrgId: string | null | undefined,
): Promise<string | null> {
	const clean = rawOrgId?.trim() ?? "";
	if (!clean || !isValidUuid(clean)) return null;
	return withTenantReadCtx(clean, async (tx) => {
		const [row] = await tx
			.select({ id: organizations.id })
			.from(organizations)
			.where(eq(organizations.id, clean))
			.limit(1);
		return row?.id ?? null;
	});
}

/**
 * Фолбэк для одноклиниковой установки: возвращает `organizationId` только если в БД ровно 1 организация.
 */
export async function resolveSingleOrganizationId(): Promise<
	| { readonly status: "found"; readonly organizationId: string }
	| { readonly status: "empty" }
	| { readonly status: "multiple" }
> {
	const rows = await listPublicRouteIndexEntries("org_directory", { limit: 2 });
	if (rows.length > 1) return { status: "multiple" };
	const first = rows[0];
	if (!first) return { status: "empty" };
	return { status: "found", organizationId: first.organizationId };
}

export async function resolveBudgetTokenTenant(
	rawToken: string,
	options?: { readonly includeExpired?: boolean | undefined },
): Promise<{ readonly organizationId: string } | null> {
	const res = await resolvePublicRouteIndex("budget_token", rawToken, options);
	return res.status === "found" ? { organizationId: res.organizationId } : null;
}

export async function resolveWarrantyCertificateTenant(
	rawCertNum: string,
): Promise<
	| {
			readonly organizationId: string;
			readonly matchedSource:
				| "warranty_certificates"
				| "implant_installations"
				| "lab_orders";
	  }
	| null
> {
	const res = await resolvePublicRouteIndex("warranty_certificate", rawCertNum);
	if (res.status !== "found") return null;
	const rawSource = res.metadataJson.matchedSource;
	const matchedSource =
		rawSource === "implant_installations" || rawSource === "lab_orders"
			? rawSource
			: "warranty_certificates";
	return {
		organizationId: res.organizationId,
		matchedSource,
	};
}

export async function resolveLabOrderTokenTenant(
	rawToken: string,
): Promise<{ readonly organizationId: string } | null> {
	const res = await resolvePublicRouteIndex("lab_order_token", rawToken);
	return res.status === "found" ? { organizationId: res.organizationId } : null;
}

export async function resolveAppointmentActionCodeTenant(
	rawCode: string,
	options?: { readonly includeExpired?: boolean | undefined },
): Promise<{ readonly organizationId: string } | null> {
	const res = await resolvePublicRouteIndex("appointment_action_code", rawCode, options);
	return res.status === "found" ? { organizationId: res.organizationId } : null;
}

export async function resolvePhotoBridgeSessionJobRow(
	queueName: string,
	token: string,
): Promise<{
	readonly id: string;
	readonly organizationId: string | null;
	readonly payload: unknown;
} | null> {
	const res = await resolvePublicRouteIndex("photo_bridge_session", token);
	if (res.status !== "found") return null;
	return withTenantReadCtx(res.organizationId, async (tx) => {
		const [row] = await tx
			.select({
				id: systemBackgroundJobs.id,
				organizationId: systemBackgroundJobs.organizationId,
				payload: systemBackgroundJobs.payload,
			})
			.from(systemBackgroundJobs)
			.where(
				and(
					eq(systemBackgroundJobs.queueName, queueName),
					eq(systemBackgroundJobs.taskName, token),
				),
			)
			.limit(1);
		return row ?? null;
	});
}

export async function resolvePatientTenantById(
	rawPatientId: string,
): Promise<string | null> {
	const patientId = rawPatientId.trim();
	if (!patientId || !isValidUuid(patientId)) return null;
	const res = await resolvePublicRouteIndex("patient_id", patientId);
	return res.status === "found" ? res.organizationId : null;
}

export async function loadActiveRevokedPortalTokenHashes(
	limit: number,
	now = new Date(),
): Promise<string[]> {
	const entries = await listPublicRouteIndexEntries("portal_revoked_token", {
		limit,
		expiresAfter: now,
	});
	const hashes: string[] = [];
	for (const entry of entries) {
		const hash = entry.metadataJson.revokedTokenHash;
		if (typeof hash === "string" && hash.length > 0) {
			hashes.push(hash);
		}
	}
	return hashes;
}

export async function resolveAcquiringWebhookCandidateOrgIds(
	channel: "sber_pos" | "sberbank" | "sbp",
	orderId: string,
	payloadOrgId?: string,
): Promise<string[]> {
	const kind = channel === "sbp" ? "sbp_operation" : "sber_order";
	const res = await resolvePublicRouteIndex(kind, orderId);
	if (res.status === "found") {
		return [res.organizationId];
	}
	if (res.status === "ambiguous") {
		return res.candidateOrgIds;
	}
	if (payloadOrgId && isValidUuid(payloadOrgId)) {
		return [payloadOrgId];
	}
	return [];
}

export async function resolveSberOrderOrganizationId(
	orderId: string,
): Promise<PublicTokenResolutionResult> {
	const res = await resolvePublicRouteIndex("sber_order", String(orderId));
	if (res.status === "ambiguous") return { status: "ambiguous" };
	if (res.status === "not_found") return { status: "not_found" };
	return { status: "found", organizationId: res.organizationId };
}

export async function resolveSbpWebhookOrganizationId(
	operationId: string,
): Promise<
	| {
			readonly status: "found";
			readonly organizationId: string;
			readonly source: "sberbankTransactions" | "payments";
	  }
	| { readonly status: "not_found" }
	| { readonly status: "ambiguous" }
> {
	const res = await resolvePublicRouteIndex("sbp_operation", String(operationId));
	if (res.status === "ambiguous") return { status: "ambiguous" };
	if (res.status === "not_found") return { status: "not_found" };
	const source =
		res.metadataJson.source === "payments"
			? "payments"
			: "sberbankTransactions";
	return {
		status: "found",
		organizationId: res.organizationId,
		source,
	};
}

export async function resolveMedflexClinicOrganizationId(
	clinicExternalId: string,
): Promise<string | null> {
	const res = await resolvePublicRouteIndex("medflex_clinic", clinicExternalId);
	return res.status === "found" ? res.organizationId : null;
}

export async function resolveMaxBotOrganizationId(
	botId: string,
): Promise<PublicTokenResolutionResult> {
	const res = await resolvePublicRouteIndex("max_bot", botId);
	if (res.status === "ambiguous") return { status: "ambiguous" };
	if (res.status === "not_found") return { status: "not_found" };
	return { status: "found", organizationId: res.organizationId };
}

export async function resolveWhatsappVerifyTokenOrganizationId(
	token: string,
): Promise<string | null> {
	const res = await resolvePublicRouteIndex("whatsapp_verify_token", token);
	return res.status === "found" ? res.organizationId : null;
}

export async function resolveWhatsappPhoneNumberOrganizationId(
	phoneNumberId: string,
): Promise<string | null> {
	const res = await resolvePublicRouteIndex("whatsapp_phone_number_id", phoneNumberId);
	return res.status === "found" ? res.organizationId : null;
}

export async function resolveTelephonyClinicOrganizationByPhone(
	e164: string,
	national10: string,
): Promise<string | null> {
	const trimmedE164 = e164.trim();
	const e164Digits = trimmedE164.replace(/\D/g, "");
	if (e164Digits.length >= 7) {
		const exactRes = await resolvePublicRouteIndex("clinic_phone", e164Digits);
		if (exactRes.status === "found") return exactRes.organizationId;
	}
	// Legacy 10-digit index fallback only for RU/KZ (+7) or non-prefixed local calls
	// so foreign E.164 numbers (+1/+49/+998...) never collide with Russian clinic DIDs.
	const isForeignIntl = trimmedE164.startsWith("+") && !trimmedE164.startsWith("+7");
	if (isForeignIntl) {
		return null;
	}
	const digits = national10.replace(/\D/g, "") || e164Digits;
	const candidateKey =
		digits.length >= 10
			? digits.slice(-10)
			: (trimmedE164 || national10.trim()).toLowerCase();
	if (!candidateKey) return null;
	const res = await resolvePublicRouteIndex("clinic_phone", candidateKey);
	return res.status === "found" ? res.organizationId : null;
}

export async function resolveDicomScpOrganizationId(
	targetAe: string,
): Promise<string | null> {
	const clean = targetAe.trim();
	if (!clean) return null;
	if (isValidUuid(clean)) {
		return organizationExistsInTenantCtx(clean);
	}
	const exactRes = await resolvePublicRouteIndex("dicom_ae", clean);
	if (exactRes.status === "found") return exactRes.organizationId;
	if (exactRes.status === "ambiguous") return null;

	const lower = clean.toLowerCase();
	if (lower !== clean) {
		const lowerRes = await resolvePublicRouteIndex("dicom_ae", lower);
		if (lowerRes.status === "found") return lowerRes.organizationId;
	}
	return null;
}

/**
 * Унифицированная точка 1-го шага 2-шаговой резолюции тенанта по публичному токену
 * или внешнему идентификатору без раскрытия данных записей (через `public_route_index`).
 */
export async function resolveTenantByPublicToken(
	kind: PublicTokenResourceKind,
	tokenOrExternalId: string,
): Promise<PublicTokenResolutionResult> {
	switch (kind) {
		case "budget_token": {
			const res = await resolveBudgetTokenTenant(tokenOrExternalId);
			return res
				? { status: "found", organizationId: res.organizationId }
				: { status: "not_found" };
		}
		case "warranty_certificate": {
			const res = await resolveWarrantyCertificateTenant(tokenOrExternalId);
			return res
				? { status: "found", organizationId: res.organizationId }
				: { status: "not_found" };
		}
		case "lab_order_token": {
			const res = await resolveLabOrderTokenTenant(tokenOrExternalId);
			return res
				? { status: "found", organizationId: res.organizationId }
				: { status: "not_found" };
		}
		case "appointment_action_code": {
			const res = await resolveAppointmentActionCodeTenant(tokenOrExternalId);
			return res
				? { status: "found", organizationId: res.organizationId }
				: { status: "not_found" };
		}
		case "photo_bridge_session":
			return resolvePublicRouteIndex("photo_bridge_session", tokenOrExternalId).then(
				(res) =>
					res.status === "found"
						? { status: "found", organizationId: res.organizationId }
						: res.status === "ambiguous"
							? { status: "ambiguous" }
							: { status: "not_found" },
			);
		case "patient_id": {
			const orgId = await resolvePatientTenantById(tokenOrExternalId);
			return orgId
				? { status: "found", organizationId: orgId }
				: { status: "not_found" };
		}
		case "sber_order":
			return resolveSberOrderOrganizationId(tokenOrExternalId);
		case "sbp_operation": {
			const res = await resolveSbpWebhookOrganizationId(tokenOrExternalId);
			if (res.status === "ambiguous") return { status: "ambiguous" };
			if (res.status === "not_found") return { status: "not_found" };
			return { status: "found", organizationId: res.organizationId };
		}
		case "medflex_clinic": {
			const orgId = await resolveMedflexClinicOrganizationId(tokenOrExternalId);
			return orgId
				? { status: "found", organizationId: orgId }
				: { status: "not_found" };
		}
		case "max_bot":
			return resolveMaxBotOrganizationId(tokenOrExternalId);
		case "whatsapp_verify_token": {
			const orgId =
				await resolveWhatsappVerifyTokenOrganizationId(tokenOrExternalId);
			return orgId
				? { status: "found", organizationId: orgId }
				: { status: "not_found" };
		}
		case "whatsapp_phone_number_id": {
			const orgId =
				await resolveWhatsappPhoneNumberOrganizationId(tokenOrExternalId);
			return orgId
				? { status: "found", organizationId: orgId }
				: { status: "not_found" };
		}
		case "dicom_ae": {
			const orgId = await resolveDicomScpOrganizationId(tokenOrExternalId);
			return orgId
				? { status: "found", organizationId: orgId }
				: { status: "not_found" };
		}
		case "single_org_fallback": {
			const res = await resolveSingleOrganizationId();
			if (res.status === "found") {
				return { status: "found", organizationId: res.organizationId };
			}
			return res.status === "multiple"
				? { status: "ambiguous" }
				: { status: "not_found" };
		}
	}
}
