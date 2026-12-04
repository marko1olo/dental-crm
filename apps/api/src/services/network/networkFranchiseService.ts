import { and, asc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	crossOrgEmrConsents,
	franchiseNetworkLinks,
	organizations,
	patients,
} from "../../db/schema.js";
import { NetworkDomainError } from "./networkHelpers.js";

export async function listFranchiseLinksInTx(
	tx: TenantDb,
	params: { organizationId: string },
) {
	const rows = await tx
		.select()
		.from(franchiseNetworkLinks)
		.where(eq(franchiseNetworkLinks.hqOrganizationId, params.organizationId))
		.orderBy(asc(franchiseNetworkLinks.createdAt), asc(franchiseNetworkLinks.id));

	return {
		items: rows.map((r) => ({
			id: r.id,
			hqOrganizationId: r.hqOrganizationId,
			franchiseeOrganizationId: r.franchiseeOrganizationId,
			royaltyRateBps: r.royaltyRateBps,
			allowCrossOrgEmrWithConsent: r.allowCrossOrgEmrWithConsent,
			status: r.status,
			createdAt: r.createdAt.toISOString(),
			updatedAt: r.updatedAt.toISOString(),
		})),
	};
}

export async function upsertFranchiseLinkInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		franchiseeOrganizationId: string;
		royaltyRateBps: number;
		allowCrossOrgEmrWithConsent: boolean;
		status: "active" | "suspended" | "terminated";
	},
) {
	if (params.franchiseeOrganizationId === params.organizationId) {
		throw new NetworkDomainError(
			400,
			"SelfFranchiseLink",
			"Организация не может быть франчайзи самой себя.",
		);
	}

	const [targetOrg] = await tx
		.select({ id: organizations.id })
		.from(organizations)
		.where(eq(organizations.id, params.franchiseeOrganizationId))
		.limit(1);

	if (!targetOrg) {
		throw new NetworkDomainError(
			404,
			"FranchiseeOrganizationNotFound",
			`Организация-франчайзи ${params.franchiseeOrganizationId} не найдена.`,
		);
	}

	const now = new Date();
	const [link] = await tx
		.insert(franchiseNetworkLinks)
		.values({
			hqOrganizationId: params.organizationId,
			franchiseeOrganizationId: params.franchiseeOrganizationId,
			royaltyRateBps: params.royaltyRateBps,
			allowCrossOrgEmrWithConsent: params.allowCrossOrgEmrWithConsent,
			status: params.status,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [
				franchiseNetworkLinks.hqOrganizationId,
				franchiseNetworkLinks.franchiseeOrganizationId,
			],
			set: {
				royaltyRateBps: params.royaltyRateBps,
				allowCrossOrgEmrWithConsent: params.allowCrossOrgEmrWithConsent,
				status: params.status,
				updatedAt: now,
			},
		})
		.returning();

	if (!link) {
		throw new Error("Не удалось сохранить связь франчайзи.");
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "franchise_network_link",
			entityId: link.id,
			action: "upsert_franchise_link",
			actorUserId: params.actorUserId,
			reason: `Франшиза ${params.franchiseeOrganizationId}: ${params.royaltyRateBps} bps (${params.status})`,
		},
		tx,
	);

	return {
		id: link.id,
		hqOrganizationId: link.hqOrganizationId,
		franchiseeOrganizationId: link.franchiseeOrganizationId,
		royaltyRateBps: link.royaltyRateBps,
		allowCrossOrgEmrWithConsent: link.allowCrossOrgEmrWithConsent,
		status: link.status,
		createdAt: link.createdAt.toISOString(),
		updatedAt: link.updatedAt.toISOString(),
	};
}

export async function listCrossOrgEmrConsentsInTx(
	tx: TenantDb,
	params: { organizationId: string; patientId?: string | undefined },
) {
	const conditions = [eq(crossOrgEmrConsents.organizationId, params.organizationId)];
	if (params.patientId) {
		conditions.push(eq(crossOrgEmrConsents.patientId, params.patientId));
	}

	const rows = await tx
		.select()
		.from(crossOrgEmrConsents)
		.where(and(...conditions))
		.orderBy(asc(crossOrgEmrConsents.createdAt), asc(crossOrgEmrConsents.id));

	return {
		items: rows.map((r) => ({
			id: r.id,
			organizationId: r.organizationId,
			targetOrganizationId: r.targetOrganizationId,
			patientId: r.patientId,
			scope: r.scope,
			status: r.status,
			grantedAt: r.grantedAt.toISOString(),
			expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
			revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
		})),
	};
}

export async function createCrossOrgEmrConsentInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		targetOrganizationId: string;
		patientId: string;
		scope: "full_emr" | "imaging_only" | "allergies_and_formula";
		expiresAt?: string | undefined;
	},
) {
	if (params.targetOrganizationId === params.organizationId) {
		throw new NetworkDomainError(
			400,
			"SameOrganizationConsent",
			"Целевая организация должна отличаться от текущей.",
		);
	}

	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				eq(patients.id, params.patientId),
			),
		)
		.limit(1);

	if (!patientRow) {
		throw new NetworkDomainError(
			404,
			"PatientNotFound",
			`Пациент ${params.patientId} не найден.`,
		);
	}

	const [linkRow] = await tx
		.select({
			id: franchiseNetworkLinks.id,
			allowCrossOrgEmrWithConsent:
				franchiseNetworkLinks.allowCrossOrgEmrWithConsent,
			status: franchiseNetworkLinks.status,
		})
		.from(franchiseNetworkLinks)
		.where(
			and(
				eq(franchiseNetworkLinks.hqOrganizationId, params.organizationId),
				eq(
					franchiseNetworkLinks.franchiseeOrganizationId,
					params.targetOrganizationId,
				),
			),
		)
		.limit(1);

	if (!linkRow || linkRow.status !== "active" || !linkRow.allowCrossOrgEmrWithConsent) {
		throw new NetworkDomainError(
			403,
			"FranchiseConsentDisabled",
			"Кросс-юрлицевой обмен ЭМК не разрешён активной связкой франшизы (152-ФЗ).",
		);
	}

	const now = new Date();
	const expiresDate = params.expiresAt ? new Date(params.expiresAt) : null;
	const [consent] = await tx
		.insert(crossOrgEmrConsents)
		.values({
			organizationId: params.organizationId,
			targetOrganizationId: params.targetOrganizationId,
			patientId: params.patientId,
			scope: params.scope,
			status: "active",
			grantedAt: now,
			expiresAt: expiresDate,
			revokedAt: null,
			createdByUserId: params.actorUserId,
		})
		.onConflictDoUpdate({
			target: [
				crossOrgEmrConsents.organizationId,
				crossOrgEmrConsents.targetOrganizationId,
				crossOrgEmrConsents.patientId,
			],
			set: {
				scope: params.scope,
				status: "active",
				grantedAt: now,
				expiresAt: expiresDate,
				revokedAt: null,
				createdByUserId: params.actorUserId,
			},
		})
		.returning();

	if (!consent) {
		throw new Error("Не удалось зафиксировать 152-ФЗ согласие на обмен ЭМК.");
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "cross_org_emr_consent",
			entityId: consent.id,
			action: "grant_cross_org_emr_consent",
			actorUserId: params.actorUserId,
			reason: `Выдано согласие 152-ФЗ (${params.scope}) для организации ${params.targetOrganizationId}`,
		},
		tx,
	);

	return {
		id: consent.id,
		organizationId: consent.organizationId,
		targetOrganizationId: consent.targetOrganizationId,
		patientId: consent.patientId,
		scope: consent.scope,
		status: consent.status,
		grantedAt: consent.grantedAt.toISOString(),
		expiresAt: consent.expiresAt ? consent.expiresAt.toISOString() : null,
		revokedAt: null,
	};
}

export async function revokeCrossOrgEmrConsentInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		consentId: string;
	},
) {
	const now = new Date();
	const [updated] = await tx
		.update(crossOrgEmrConsents)
		.set({
			status: "revoked",
			revokedAt: now,
		})
		.where(
			and(
				eq(crossOrgEmrConsents.organizationId, params.organizationId),
				eq(crossOrgEmrConsents.id, params.consentId),
			),
		)
		.returning();

	if (!updated) {
		throw new NetworkDomainError(
			404,
			"CrossOrgConsentNotFound",
			`Согласие ${params.consentId} не найдено.`,
		);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "cross_org_emr_consent",
			entityId: updated.id,
			action: "revoke_cross_org_emr_consent",
			actorUserId: params.actorUserId,
			reason: "Отзыв 152-ФЗ согласия на кросс-юрлицевой обмен ЭМК",
		},
		tx,
	);

	return {
		id: updated.id,
		status: updated.status,
		revokedAt: updated.revokedAt ? updated.revokedAt.toISOString() : null,
	};
}
