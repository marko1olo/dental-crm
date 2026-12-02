import { and, eq, gt, ilike, or, sql } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { type TenantDb, withSuperuserBypass, withTenantReadCtx } from "../db/rls.js";
import { appointmentActionCodes } from "../db/communicationsSchema.js";
import {
	clinics,
	denteMaxBotConfigs,
	denteWhatsappBotConfigs,
	labOrders,
	medflexIntegrations,
	organizations,
	patientImplantInstallations,
	patients,
	payments,
	portalBudgetTokens,
	portalRevokedTokens,
	sberbankTransactions,
	systemBackgroundJobs,
	warrantyCertificates,
} from "../db/schema.js";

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
	const rows = await withSuperuserBypass(async (tx) =>
		tx.select({ id: organizations.id }).from(organizations).limit(2),
	);
	if (rows.length > 1) return { status: "multiple" };
	const first = rows[0];
	if (!first) return { status: "empty" };
	return { status: "found", organizationId: first.id };
}

export async function resolveBudgetTokenTenant(
	rawToken: string,
): Promise<{ readonly organizationId: string } | null> {
	const token = rawToken.trim();
	if (!token) return null;
	return withSuperuserBypass(async (tx) => {
		const [row] = await tx
			.select({ organizationId: portalBudgetTokens.organizationId })
			.from(portalBudgetTokens)
			.where(eq(portalBudgetTokens.token, token))
			.limit(1);
		return row ? { organizationId: row.organizationId } : null;
	});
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
	const certNum = rawCertNum.trim();
	if (!certNum) return null;
	return withSuperuserBypass(async (tx) => {
		const [cert] = await tx
			.select({ organizationId: warrantyCertificates.organizationId })
			.from(warrantyCertificates)
			.where(eq(warrantyCertificates.certificateNumber, certNum))
			.limit(1);
		if (cert) {
			return {
				organizationId: cert.organizationId,
				matchedSource: "warranty_certificates" as const,
			};
		}

		const isUuid = isValidUuid(certNum);
		const [inst] = await tx
			.select({ organizationId: patientImplantInstallations.organizationId })
			.from(patientImplantInstallations)
			.where(
				or(
					isUuid ? eq(patientImplantInstallations.id, certNum) : sql`false`,
					sql`('IMP-PASSPORT-' || ${patientImplantInstallations.toothNumberFdi} || '-' || upper(substring(${patientImplantInstallations.id}::text, 1, 8))) = ${certNum}`,
					eq(patientImplantInstallations.serialNumber, certNum),
					eq(patientImplantInstallations.lotNumber, certNum),
				),
			)
			.limit(1);
		if (inst) {
			return {
				organizationId: inst.organizationId,
				matchedSource: "implant_installations" as const,
			};
		}

		const [order] = await tx
			.select({ organizationId: labOrders.organizationId })
			.from(labOrders)
			.where(
				or(
					isUuid ? eq(labOrders.id, certNum) : sql`false`,
					eq(labOrders.orderNumber, certNum),
					sql`('WP-' || upper(substring(replace(${labOrders.organizationId}::text, '-', ''), 1, 6)) || '-' || ${labOrders.orderNumber}) = ${certNum}`,
				),
			)
			.limit(1);
		if (order) {
			return {
				organizationId: order.organizationId,
				matchedSource: "lab_orders" as const,
			};
		}

		return null;
	});
}

export async function resolveLabOrderTokenTenant(
	rawToken: string,
): Promise<{ readonly organizationId: string } | null> {
	const token = rawToken.trim();
	if (!token) return null;
	return withSuperuserBypass(async (tx) => {
		const [row] = await tx
			.select({ organizationId: labOrders.organizationId })
			.from(labOrders)
			.where(eq(labOrders.secureToken, token))
			.limit(1);
		return row ? { organizationId: row.organizationId } : null;
	});
}

export async function resolveAppointmentActionCodeTenant(
	rawCode: string,
): Promise<{ readonly organizationId: string } | null> {
	const code = rawCode.trim();
	if (!code) return null;
	return withSuperuserBypass(async (tx) => {
		const [row] = await tx
			.select({ organizationId: appointmentActionCodes.organizationId })
			.from(appointmentActionCodes)
			.where(eq(appointmentActionCodes.code, code))
			.limit(1);
		return row ? { organizationId: row.organizationId } : null;
	});
}

export async function resolvePhotoBridgeSessionJobRow(
	queueName: string,
	token: string,
): Promise<{
	readonly id: string;
	readonly organizationId: string | null;
	readonly payload: unknown;
} | null> {
	return withSuperuserBypass(async (tx) => {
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

export async function persistNonTenantPhotoBridgeJob(
	callback: (tx: TenantDb) => Promise<void>,
): Promise<void> {
	await withSuperuserBypass(callback);
}

export async function deletePhotoBridgeJobByToken(
	queueName: string,
	token: string,
): Promise<void> {
	await withSuperuserBypass(async (tx) => {
		await tx
			.delete(systemBackgroundJobs)
			.where(
				and(
					eq(systemBackgroundJobs.queueName, queueName),
					eq(systemBackgroundJobs.taskName, token),
				),
			);
	});
}

export async function deletePhotoBridgeJobById(jobId: string): Promise<void> {
	await withSuperuserBypass(async (tx) => {
		await tx
			.delete(systemBackgroundJobs)
			.where(eq(systemBackgroundJobs.id, jobId));
	});
}

export async function resolvePatientTenantById(
	rawPatientId: string,
): Promise<string | null> {
	const patientId = rawPatientId.trim();
	if (!patientId || !isValidUuid(patientId)) return null;
	return withSuperuserBypass(async (tx) => {
		const [row] = await tx
			.select({ organizationId: patients.organizationId })
			.from(patients)
			.where(eq(patients.id, patientId))
			.limit(1);
		return row?.organizationId ?? null;
	});
}

export async function loadActiveRevokedPortalTokenHashes(
	limit: number,
	now = new Date(),
): Promise<string[]> {
	const rows = await withSuperuserBypass(async (tx) =>
		tx
			.select({ tokenHash: portalRevokedTokens.tokenHash })
			.from(portalRevokedTokens)
			.where(gt(portalRevokedTokens.expiresAt, now))
			.limit(limit),
	);
	return rows.map((r) => r.tokenHash);
}

export async function resolveAcquiringWebhookCandidateOrgIds(
	channel: "sber_pos" | "sberbank" | "sbp",
	orderId: string,
	payloadOrgId?: string,
): Promise<string[]> {
	const uniqueOrgIds = new Set<string>();
	await withSuperuserBypass(async (tx) => {
		const txRows = await tx
			.select({ organizationId: sberbankTransactions.organizationId })
			.from(sberbankTransactions)
			.where(eq(sberbankTransactions.orderId, orderId))
			.limit(5);
		for (const row of txRows) {
			if (row.organizationId) uniqueOrgIds.add(row.organizationId);
		}

		if (channel === "sbp") {
			const mutationId = `sbp:${orderId}`;
			const paymentRows = await tx
				.select({ organizationId: payments.organizationId })
				.from(payments)
				.where(
					or(
						eq(payments.clientMutationId, mutationId),
						eq(payments.clientMutationId, orderId),
					),
				)
				.limit(5);
			for (const row of paymentRows) {
				if (row.organizationId) uniqueOrgIds.add(row.organizationId);
			}
		}

		if (
			uniqueOrgIds.size === 0 &&
			payloadOrgId &&
			isValidUuid(payloadOrgId)
		) {
			uniqueOrgIds.add(payloadOrgId);
		}
	});
	return [...uniqueOrgIds];
}

export async function resolveSberOrderOrganizationId(
	orderId: string,
): Promise<PublicTokenResolutionResult> {
	const rows = await withSuperuserBypass(async (tx) =>
		tx
			.selectDistinct({ organizationId: sberbankTransactions.organizationId })
			.from(sberbankTransactions)
			.where(eq(sberbankTransactions.orderId, String(orderId)))
			.limit(2),
	);
	if (rows.length > 1) return { status: "ambiguous" };
	const first = rows[0];
	if (!first) return { status: "not_found" };
	return { status: "found", organizationId: first.organizationId };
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
	return withSuperuserBypass(async (tx) => {
		const sberRows = await tx
			.selectDistinct({ organizationId: sberbankTransactions.organizationId })
			.from(sberbankTransactions)
			.where(eq(sberbankTransactions.orderId, String(operationId)))
			.limit(2);
		if (sberRows.length > 1) {
			return { status: "ambiguous" as const };
		}
		if (sberRows[0]) {
			return {
				status: "found" as const,
				organizationId: sberRows[0].organizationId,
				source: "sberbankTransactions" as const,
			};
		}

		const mutationId = `sbp:${operationId}`;
		const paymentRows = await tx
			.selectDistinct({ organizationId: payments.organizationId })
			.from(payments)
			.where(
				or(
					eq(payments.clientMutationId, mutationId),
					eq(payments.clientMutationId, String(operationId)),
				),
			)
			.limit(2);
		if (paymentRows.length > 1) {
			return { status: "ambiguous" as const };
		}
		if (paymentRows[0]) {
			return {
				status: "found" as const,
				organizationId: paymentRows[0].organizationId,
				source: "payments" as const,
			};
		}
		return { status: "not_found" as const };
	});
}

export async function resolveMedflexClinicOrganizationId(
	clinicExternalId: string,
): Promise<string | null> {
	const normalizedId = clinicExternalId.trim();
	if (!normalizedId) return null;
	const rows = await withSuperuserBypass(async (tx) =>
		tx
			.selectDistinct({ organizationId: medflexIntegrations.organizationId })
			.from(medflexIntegrations)
			.where(eq(medflexIntegrations.clinicExternalId, normalizedId))
			.limit(2),
	);
	if (rows.length !== 1) return null;
	return rows[0]?.organizationId ?? null;
}

export async function resolveMaxBotOrganizationId(
	botId: string,
): Promise<PublicTokenResolutionResult> {
	const cleanBotId = botId.trim();
	if (!cleanBotId) return { status: "not_found" };
	const rows = await withSuperuserBypass(async (tx) =>
		tx
			.selectDistinct({ organizationId: denteMaxBotConfigs.organizationId })
			.from(denteMaxBotConfigs)
			.where(eq(denteMaxBotConfigs.botId, cleanBotId))
			.limit(2),
	);
	if (rows.length > 1) return { status: "ambiguous" };
	const first = rows[0];
	if (!first) return { status: "not_found" };
	return { status: "found", organizationId: first.organizationId };
}

export async function resolveWhatsappVerifyTokenOrganizationId(
	token: string,
): Promise<string | null> {
	const clean = token.trim();
	if (!clean) return null;
	return withSuperuserBypass(async (tx) => {
		const [row] = await tx
			.select({ organizationId: denteWhatsappBotConfigs.organizationId })
			.from(denteWhatsappBotConfigs)
			.where(eq(denteWhatsappBotConfigs.webhookVerifyToken, clean))
			.limit(1);
		return row?.organizationId ?? null;
	});
}

export async function resolveWhatsappPhoneNumberOrganizationId(
	phoneNumberId: string,
): Promise<string | null> {
	const clean = phoneNumberId.trim();
	if (!clean) return null;
	return withSuperuserBypass(async (tx) => {
		const [row] = await tx
			.select({ organizationId: denteWhatsappBotConfigs.organizationId })
			.from(denteWhatsappBotConfigs)
			.where(eq(denteWhatsappBotConfigs.phoneNumberId, clean))
			.limit(1);
		return row?.organizationId ?? null;
	});
}

export async function resolveTelephonyClinicOrganizationByPhone(
	e164: string,
	national10: string,
): Promise<string | null> {
	const matchedClinics = await withSuperuserBypass(async (tx) =>
		tx
			.selectDistinct({ organizationId: clinics.organizationId })
			.from(clinics)
			.where(
				or(
					eq(clinics.phone, e164),
					ilike(clinics.phone, `%${national10}%`),
					sql`regexp_replace(coalesce(${clinics.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${national10}%`}`,
				),
			)
			.limit(2),
	);
	if (matchedClinics.length === 1 && matchedClinics[0]?.organizationId) {
		return matchedClinics[0].organizationId;
	}
	return null;
}

export async function resolveDicomScpOrganizationId(
	targetAe: string,
): Promise<string | null> {
	const clean = targetAe.trim();
	if (!clean) return null;
	if (isValidUuid(clean)) {
		return organizationExistsInTenantCtx(clean);
	}
	const rows = await withSuperuserBypass(async (tx) =>
		tx
			.selectDistinct({ id: organizations.id })
			.from(organizations)
			.where(
				or(
					eq(organizations.loginId, clean.toLowerCase()),
					eq(organizations.name, clean),
				),
			)
			.limit(2),
	);
	if (rows.length !== 1) return null;
	return rows[0]?.id ?? null;
}

/**
 * Унифицированная точка 1-го шага 2-шаговой резолюции тенанта по публичному токену
 * или внешнему идентификатору без раскрытия данных записей.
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
		case "photo_bridge_session": {
			const res = await resolvePhotoBridgeSessionJobRow(
				"photo_bridge_session",
				tokenOrExternalId,
			);
			return res?.organizationId && isValidUuid(res.organizationId)
				? { status: "found", organizationId: res.organizationId }
				: { status: "not_found" };
		}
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
