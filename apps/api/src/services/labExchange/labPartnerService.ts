import crypto from "node:crypto";
import type {
	AssignLabOrderPartnerBody,
	CreateDentalLabPartnerBody,
	CreateLabPartnerTokenBody,
	LabPartnerTokenScope,
	UpdateDentalLabPartnerBody,
} from "@dental/shared";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	dentalLabPartners,
	labOrders,
	labPartnerAccessTokens,
	type DentalLabPartnerRow,
	type LabPartnerAccessTokenRow,
} from "../../db/schema.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import { LabExchangeDomainError } from "./labExchangeErrors.js";

export interface AuthenticatedLabPartnerContext {
	organizationId: string;
	partner: DentalLabPartnerRow;
	tokenId: string;
	scopes: string[];
}

export interface IssuedLabPartnerTokenResult {
	token: Omit<LabPartnerAccessTokenRow, "tokenHash">;
	rawToken: string;
}

export function hashLabPartnerToken(rawToken: string): string {
	return crypto.createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export function extractLabPartnerRawToken(request: FastifyRequest): string | null {
	const headerToken = request.headers["x-lab-partner-token"];
	if (typeof headerToken === "string" && headerToken.trim().length > 0) {
		return headerToken.trim();
	}
	const authHeader = request.headers.authorization;
	if (typeof authHeader === "string") {
		const trimmed = authHeader.trim();
		if (trimmed.toLowerCase().startsWith("bearer ")) {
			const bearer = trimmed.slice(7).trim();
			if (bearer.length > 0) return bearer;
		}
	}
	return null;
}

export async function authenticateLabPartnerRequest(
	request: FastifyRequest,
	requiredScope: LabPartnerTokenScope,
): Promise<AuthenticatedLabPartnerContext> {
	const rawToken = extractLabPartnerRawToken(request);
	if (!rawToken) {
		throw new LabExchangeDomainError(
			401,
			"PartnerTokenUnauthorized",
			"Требуется токен партнёра лаборатории (Authorization Bearer или x-lab-partner-token).",
		);
	}

	const now = new Date();
	const tokenHash = hashLabPartnerToken(rawToken);
	const resolved = await resolvePublicRouteIndex("lab_partner_token", tokenHash, {
		activeAt: now,
	});
	if (resolved.status !== "found") {
		throw new LabExchangeDomainError(
			401,
			"PartnerTokenUnauthorized",
			"Токен лаборатории недействителен или отозван.",
		);
	}

	const authResult = await withTenantReadCtx(resolved.organizationId, async (tx) => {
		const [tokenRow] = await tx
			.select()
			.from(labPartnerAccessTokens)
			.where(
				and(
					eq(labPartnerAccessTokens.organizationId, resolved.organizationId),
					eq(labPartnerAccessTokens.tokenHash, tokenHash),
				),
			)
			.limit(1);

		if (!tokenRow || tokenRow.revokedAt !== null || tokenRow.expiresAt <= now) {
			throw new LabExchangeDomainError(
				401,
				"PartnerTokenUnauthorized",
				"Срок действия токена лаборатории истёк или он отозван.",
			);
		}

		if (!tokenRow.scopes.includes(requiredScope)) {
			throw new LabExchangeDomainError(
				403,
				"PartnerTokenForbidden",
				`Недостаточно прав токена лаборатории: требуется право ${requiredScope}.`,
			);
		}

		const [partner] = await tx
			.select()
			.from(dentalLabPartners)
			.where(
				and(
					eq(dentalLabPartners.organizationId, resolved.organizationId),
					eq(dentalLabPartners.id, tokenRow.labPartnerId),
				),
			)
			.limit(1);

		if (!partner) {
			throw new LabExchangeDomainError(
				404,
				"PartnerNotFound",
				"Партнёр-лаборатория не найден.",
			);
		}
		if (partner.status !== "active") {
			throw new LabExchangeDomainError(
				403,
				"PartnerInactive",
				"Доступ партнёра-лаборатории приостановлен.",
			);
		}

		return {
			organizationId: resolved.organizationId,
			partner,
			tokenId: tokenRow.id,
			scopes: tokenRow.scopes,
		};
	});

	await withTenantWriteCtx(authResult.organizationId, async (tx) => {
		await tx
			.update(labPartnerAccessTokens)
			.set({ lastUsedAt: now })
			.where(
				and(
					eq(labPartnerAccessTokens.organizationId, authResult.organizationId),
					eq(labPartnerAccessTokens.id, authResult.tokenId),
				),
			);
	});

	return authResult;
}

export async function listDentalLabPartners(
	tx: TenantDb,
	organizationId: string,
	status?: string | undefined,
): Promise<DentalLabPartnerRow[]> {
	const conditions = [eq(dentalLabPartners.organizationId, organizationId)];
	if (status) {
		conditions.push(eq(dentalLabPartners.status, status));
	}
	return tx
		.select()
		.from(dentalLabPartners)
		.where(and(...conditions))
		.orderBy(asc(dentalLabPartners.name), asc(dentalLabPartners.id));
}

export async function createDentalLabPartner(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: CreateDentalLabPartnerBody,
): Promise<DentalLabPartnerRow> {
	const [created] = await tx
		.insert(dentalLabPartners)
		.values({
			organizationId,
			name: body.name,
			legalName: body.legalName ?? null,
			inn: body.inn ?? null,
			contactName: body.contactName ?? null,
			contactPhone: body.contactPhone ?? null,
			contactEmail: body.contactEmail ?? null,
			defaultSlaDays: body.defaultSlaDays,
			anonymizePatientFio: body.anonymizePatientFio,
			catalogPricesJson: body.catalogPricesJson,
			status: "active",
			notes: body.notes ?? null,
		})
		.returning();

	if (!created) {
		throw new LabExchangeDomainError(
			500,
			"BadRequest",
			"Не удалось создать профиль зуботехнической лаборатории.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "dental_lab_partner",
			entityId: created.id,
			action: "create",
			actorUserId,
			reason: created.name,
		},
		tx,
	);

	return created;
}

export async function updateDentalLabPartner(
	tx: TenantDb,
	organizationId: string,
	partnerId: string,
	actorUserId: string | null,
	body: UpdateDentalLabPartnerBody,
): Promise<DentalLabPartnerRow> {
	const [existing] = await tx
		.select()
		.from(dentalLabPartners)
		.where(
			and(
				eq(dentalLabPartners.organizationId, organizationId),
				eq(dentalLabPartners.id, partnerId),
			),
		)
		.orderBy(asc(dentalLabPartners.id))
		.for("update");

	if (!existing) {
		throw new LabExchangeDomainError(
			404,
			"PartnerNotFound",
			"Лаборатория-партнёр не найдена.",
		);
	}

	const [updated] = await tx
		.update(dentalLabPartners)
		.set({
			...(body.name !== undefined ? { name: body.name } : {}),
			...(body.legalName !== undefined ? { legalName: body.legalName } : {}),
			...(body.inn !== undefined ? { inn: body.inn } : {}),
			...(body.contactName !== undefined ? { contactName: body.contactName } : {}),
			...(body.contactPhone !== undefined ? { contactPhone: body.contactPhone } : {}),
			...(body.contactEmail !== undefined ? { contactEmail: body.contactEmail } : {}),
			...(body.defaultSlaDays !== undefined ? { defaultSlaDays: body.defaultSlaDays } : {}),
			...(body.anonymizePatientFio !== undefined
				? { anonymizePatientFio: body.anonymizePatientFio }
				: {}),
			...(body.catalogPricesJson !== undefined
				? { catalogPricesJson: body.catalogPricesJson }
				: {}),
			...(body.status !== undefined ? { status: body.status } : {}),
			...(body.notes !== undefined ? { notes: body.notes } : {}),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(dentalLabPartners.organizationId, organizationId),
				eq(dentalLabPartners.id, partnerId),
			),
		)
		.returning();

	if (!updated) {
		throw new LabExchangeDomainError(
			404,
			"PartnerNotFound",
			"Лаборатория-партнёр не найдена.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "dental_lab_partner",
			entityId: updated.id,
			action: "update",
			actorUserId,
			reason: updated.status,
		},
		tx,
	);

	return updated;
}

export async function listLabPartnerAccessTokens(
	tx: TenantDb,
	organizationId: string,
	partnerId: string,
): Promise<Omit<LabPartnerAccessTokenRow, "tokenHash">[]> {
	const rows = await tx
		.select({
			id: labPartnerAccessTokens.id,
			organizationId: labPartnerAccessTokens.organizationId,
			labPartnerId: labPartnerAccessTokens.labPartnerId,
			tokenPrefix: labPartnerAccessTokens.tokenPrefix,
			label: labPartnerAccessTokens.label,
			scopes: labPartnerAccessTokens.scopes,
			expiresAt: labPartnerAccessTokens.expiresAt,
			revokedAt: labPartnerAccessTokens.revokedAt,
			lastUsedAt: labPartnerAccessTokens.lastUsedAt,
			createdByUserId: labPartnerAccessTokens.createdByUserId,
			createdAt: labPartnerAccessTokens.createdAt,
		})
		.from(labPartnerAccessTokens)
		.where(
			and(
				eq(labPartnerAccessTokens.organizationId, organizationId),
				eq(labPartnerAccessTokens.labPartnerId, partnerId),
			),
		)
		.orderBy(desc(labPartnerAccessTokens.createdAt));

	return rows;
}

export async function issueLabPartnerAccessToken(
	tx: TenantDb,
	organizationId: string,
	partnerId: string,
	actorUserId: string | null,
	body: CreateLabPartnerTokenBody,
): Promise<IssuedLabPartnerTokenResult> {
	const [partner] = await tx
		.select()
		.from(dentalLabPartners)
		.where(
			and(
				eq(dentalLabPartners.organizationId, organizationId),
				eq(dentalLabPartners.id, partnerId),
			),
		)
		.limit(1);

	if (!partner) {
		throw new LabExchangeDomainError(
			404,
			"PartnerNotFound",
			"Лаборатория-партнёр не найдена.",
		);
	}
	if (partner.status !== "active") {
		throw new LabExchangeDomainError(
			409,
			"PartnerInactive",
			"Нельзя выпустить токен для неактивной лаборатории.",
		);
	}

	const rawToken = `dlp_${crypto.randomBytes(32).toString("hex")}`;
	const tokenHash = hashLabPartnerToken(rawToken);
	const tokenPrefix = rawToken.slice(0, 12);
	const expiresAt = new Date(
		Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000,
	);

	const [created] = await tx
		.insert(labPartnerAccessTokens)
		.values({
			organizationId,
			labPartnerId: partnerId,
			tokenHash,
			tokenPrefix,
			label: body.label,
			scopes: body.scopes,
			expiresAt,
			createdByUserId: actorUserId,
		})
		.returning({
			id: labPartnerAccessTokens.id,
			organizationId: labPartnerAccessTokens.organizationId,
			labPartnerId: labPartnerAccessTokens.labPartnerId,
			tokenPrefix: labPartnerAccessTokens.tokenPrefix,
			label: labPartnerAccessTokens.label,
			scopes: labPartnerAccessTokens.scopes,
			expiresAt: labPartnerAccessTokens.expiresAt,
			revokedAt: labPartnerAccessTokens.revokedAt,
			lastUsedAt: labPartnerAccessTokens.lastUsedAt,
			createdByUserId: labPartnerAccessTokens.createdByUserId,
			createdAt: labPartnerAccessTokens.createdAt,
		});

	if (!created) {
		throw new LabExchangeDomainError(
			500,
			"BadRequest",
			"Не удалось выпустить токен доступа лаборатории.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_partner_access_token",
			entityId: created.id,
			action: "issue",
			actorUserId,
			reason: `${partnerId}:${created.label}`,
		},
		tx,
	);

	return { token: created, rawToken };
}

export async function revokeLabPartnerAccessToken(
	tx: TenantDb,
	organizationId: string,
	tokenId: string,
	actorUserId: string | null,
): Promise<Omit<LabPartnerAccessTokenRow, "tokenHash">> {
	const [existing] = await tx
		.select()
		.from(labPartnerAccessTokens)
		.where(
			and(
				eq(labPartnerAccessTokens.organizationId, organizationId),
				eq(labPartnerAccessTokens.id, tokenId),
			),
		)
		.orderBy(asc(labPartnerAccessTokens.id))
		.for("update");

	if (!existing) {
		throw new LabExchangeDomainError(
			404,
			"PartnerTokenNotFound",
			"Токен доступа лаборатории не найден.",
		);
	}

	const revokedAt = existing.revokedAt ?? new Date();
	const [updated] = await tx
		.update(labPartnerAccessTokens)
		.set({ revokedAt })
		.where(
			and(
				eq(labPartnerAccessTokens.organizationId, organizationId),
				eq(labPartnerAccessTokens.id, tokenId),
				isNull(labPartnerAccessTokens.revokedAt),
			),
		)
		.returning({
			id: labPartnerAccessTokens.id,
			organizationId: labPartnerAccessTokens.organizationId,
			labPartnerId: labPartnerAccessTokens.labPartnerId,
			tokenPrefix: labPartnerAccessTokens.tokenPrefix,
			label: labPartnerAccessTokens.label,
			scopes: labPartnerAccessTokens.scopes,
			expiresAt: labPartnerAccessTokens.expiresAt,
			revokedAt: labPartnerAccessTokens.revokedAt,
			lastUsedAt: labPartnerAccessTokens.lastUsedAt,
			createdByUserId: labPartnerAccessTokens.createdByUserId,
			createdAt: labPartnerAccessTokens.createdAt,
		});

	const finalToken = updated ?? {
		id: existing.id,
		organizationId: existing.organizationId,
		labPartnerId: existing.labPartnerId,
		tokenPrefix: existing.tokenPrefix,
		label: existing.label,
		scopes: existing.scopes,
		expiresAt: existing.expiresAt,
		revokedAt,
		lastUsedAt: existing.lastUsedAt,
		createdByUserId: existing.createdByUserId,
		createdAt: existing.createdAt,
	};

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_partner_access_token",
			entityId: existing.id,
			action: "revoke",
			actorUserId,
			reason: existing.label,
		},
		tx,
	);

	return finalToken;
}

export async function assignLabOrderToPartner(
	tx: TenantDb,
	organizationId: string,
	orderId: string,
	actorUserId: string | null,
	body: AssignLabOrderPartnerBody,
) {
	const [order] = await tx
		.select()
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, orderId),
			),
		)
		.orderBy(asc(labOrders.id))
		.for("update");

	if (!order) {
		throw new LabExchangeDomainError(
			404,
			"LabOrderNotFound",
			"Наряд-заказ не найден.",
		);
	}

	let partnerName: string | null = order.laboratoryName;
	if (body.labPartnerId !== undefined && body.labPartnerId !== null) {
		const [partner] = await tx
			.select()
			.from(dentalLabPartners)
			.where(
				and(
					eq(dentalLabPartners.organizationId, organizationId),
					eq(dentalLabPartners.id, body.labPartnerId),
				),
			)
			.limit(1);
		if (!partner) {
			throw new LabExchangeDomainError(
				404,
				"PartnerNotFound",
				"Лаборатория-партнёр не найдена.",
			);
		}
		if (partner.status !== "active") {
			throw new LabExchangeDomainError(
				409,
				"PartnerInactive",
				"Нельзя назначить заказ неактивной лаборатории.",
			);
		}
		partnerName = partner.name;
	} else if (body.labPartnerId === null) {
		partnerName = null;
	}

	if (body.linkedAppointmentId !== undefined && body.linkedAppointmentId !== null) {
		const [appt] = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.id, body.linkedAppointmentId),
				),
			)
			.limit(1);
		if (!appt) {
			throw new LabExchangeDomainError(
				404,
				"AppointmentNotFound",
				"Связанный приём не найден.",
			);
		}
	}

	const [updated] = await tx
		.update(labOrders)
		.set({
			...(body.labPartnerId !== undefined
				? { labPartnerId: body.labPartnerId, laboratoryName: partnerName }
				: {}),
			...(body.linkedAppointmentId !== undefined
				? { linkedAppointmentId: body.linkedAppointmentId }
				: {}),
			...(body.dueDate !== undefined
				? { dueDate: body.dueDate ? new Date(body.dueDate) : null }
				: {}),
			...(body.labCostKopecks !== undefined
				? { labCostKopecks: BigInt(body.labCostKopecks) }
				: {}),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, orderId),
			),
		)
		.returning();

	if (!updated) {
		throw new LabExchangeDomainError(
			404,
			"LabOrderNotFound",
			"Наряд-заказ не найден.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_order",
			entityId: orderId,
			action: "assign_partner",
			actorUserId,
			reason: body.labPartnerId ?? "unassigned",
		},
		tx,
	);

	return updated;
}
