import { createHash } from "node:crypto";
import {
	formatDateKeyInTimeZone,
	type FormalResponseBody,
	type VkkInvitationBody,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	generatedDocuments,
	patientReclamations,
} from "../../db/schema.js";
import { enqueueMessage } from "../communications/dispatcher.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

const TEN_DAYS_MS = 10 * 24 * 3600_000;

export function calculateZozppDeadline(receivedAt: Date): Date {
	return new Date(receivedAt.getTime() + TEN_DAYS_MS);
}

/**
 * Computes ZoZPP art. 31 / 28 statutory 3%/day penalty risk strictly in integer kopecks.
 */
export function calculateZozppPenaltyRiskKopecks(params: {
	baseAmountKopecks: number | bigint;
	receivedAt: Date;
	resolvedAt?: Date | null | undefined;
	now?: Date | undefined;
}): {
	deadlineAt: Date;
	overdueDays: number;
	penaltyKopecks: number;
} {
	const deadlineAt = calculateZozppDeadline(params.receivedAt);
	const effectiveEnd = params.resolvedAt ?? params.now ?? new Date();
	const diffMs = effectiveEnd.getTime() - deadlineAt.getTime();
	const overdueDays =
		diffMs > 0 ? Math.floor(diffMs / (24 * 3600_000)) : 0;

	if (overdueDays <= 0) {
		return { deadlineAt, overdueDays: 0, penaltyKopecks: 0 };
	}

	const base = BigInt(params.baseAmountKopecks);
	const rawPenalty = (base * 3n * BigInt(overdueDays)) / 100n;
	// Art. 28 p.5 ZoZPP: statutory penalty cannot exceed 100% of service price
	const capped = rawPenalty > base ? base : rawPenalty;
	return {
		deadlineAt,
		overdueDays,
		penaltyKopecks: Number(capped),
	};
}

export async function sendVkkInvitationInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		reclamationId: string;
		actorUserId?: string | null | undefined;
		body: VkkInvitationBody;
	},
) {
	const [reclamation] = await tx
		.select()
		.from(patientReclamations)
		.where(
			and(
				eq(patientReclamations.organizationId, params.organizationId),
				eq(patientReclamations.id, params.reclamationId),
			),
		)
		.orderBy(asc(patientReclamations.id))
		.for("update")
		.limit(1);

	if (!reclamation) {
		throw new MedLegalDomainError(
			404,
			"ReclamationNotFound",
			"Претензия пациента не найдена.",
		);
	}

	const commissionDate = new Date(params.body.commissionDateIso);
	const now = new Date();
	const text = [
		"ПРИГЛАШЕНИЕ НА ЗАСЕДАНИЕ ВРАЧЕБНОЙ КОМИССИИ (ВКК)",
		`Дата и время: ${commissionDate.toISOString()}`,
		params.body.locationText ? `Место: ${params.body.locationText}` : "",
		params.body.agendaNotes ? `Повестка: ${params.body.agendaNotes}` : "",
	]
		.filter(Boolean)
		.join("\n");

	const [doc] = await tx
		.insert(generatedDocuments)
		.values({
			organizationId: params.organizationId,
			patientId: reclamation.patientId,
			kind: "warranty_service_memo",
			status: "issued",
			title: "Приглашение на заседание врачебной комиссии (ВКК)",
			issuedAt: now,
			issuedByUserId: params.actorUserId ?? null,
			issuedSnapshotSha256: createHash("sha256").update(text, "utf8").digest("hex"),
			payloadJson: JSON.stringify({
				reclamationId: reclamation.id,
				commissionDateIso: commissionDate.toISOString(),
				locationText: params.body.locationText ?? null,
				commissionMembers: params.body.commissionMembers ?? [],
				agendaNotes: params.body.agendaNotes ?? null,
			}),
		})
		.returning();

	if (!doc) {
		throw new MedLegalDomainError(
			500,
			"VkkInvitationDocFailed",
			"Не удалось сформировать документ приглашения на ВКК.",
		);
	}

	const tz =
		(await clinicTimeZone(params.organizationId, tx)) ??
		DEFAULT_CLINIC_TIME_ZONE;
	const commissionDateKey = formatDateKeyInTimeZone(commissionDate, tz);

	if (params.body.sendChannel === "sms") {
		await enqueueMessage(
			{
				organizationId: params.organizationId,
				patientId: reclamation.patientId,
				channel: "sms",
				intent: "transactional_reply",
				scope: "service",
				body: `Приглашаем вас на очный осмотр и заседание врачебной комиссии по вашему обращению (${commissionDateKey}).`,
				dedupeKey: `vkk-invite:${reclamation.id}:${commissionDateKey}`,
			},
			tx,
		);
	}

	const deadline =
		reclamation.zozppDeadlineAt ??
		calculateZozppDeadline(reclamation.receivedAt ?? reclamation.createdAt);

	const [updated] = await tx
		.update(patientReclamations)
		.set({
			status: "under_review",
			vkkScheduledAt: commissionDate,
			vkkInvitationDocumentId: doc.id,
			vkkInvitationSentAt: now,
			zozppDeadlineAt: deadline,
			updatedAt: now,
		})
		.where(
			and(
				eq(patientReclamations.organizationId, params.organizationId),
				eq(patientReclamations.id, reclamation.id),
			),
		)
		.returning();

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "patient_reclamation",
			entityId: reclamation.id,
			action: "reclamation.vkk_invitation_issued",
			reason: `doc:${doc.id}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return {
		reclamation: updated ?? reclamation,
		document: doc,
		zozppDeadlineAt: deadline.toISOString(),
	};
}

export async function issueFormalReclamationResponseInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		reclamationId: string;
		actorUserId?: string | null | undefined;
		body: FormalResponseBody;
	},
) {
	const [reclamation] = await tx
		.select()
		.from(patientReclamations)
		.where(
			and(
				eq(patientReclamations.organizationId, params.organizationId),
				eq(patientReclamations.id, params.reclamationId),
			),
		)
		.orderBy(asc(patientReclamations.id))
		.for("update")
		.limit(1);

	if (!reclamation) {
		throw new MedLegalDomainError(
			404,
			"ReclamationNotFound",
			"Претензия пациента не найдена.",
		);
	}

	const now = new Date();
	const deadline =
		reclamation.zozppDeadlineAt ??
		calculateZozppDeadline(reclamation.receivedAt ?? reclamation.createdAt);

	const [doc] = await tx
		.insert(generatedDocuments)
		.values({
			organizationId: params.organizationId,
			patientId: reclamation.patientId,
			kind: "warranty_service_memo",
			status: "issued",
			title: "Мотивированный ответ клиники на претензию пациента",
			issuedAt: now,
			issuedByUserId: params.actorUserId ?? null,
			issuedSnapshotSha256: createHash("sha256")
				.update(params.body.responseText, "utf8")
				.digest("hex"),
			payloadJson: JSON.stringify({
				reclamationId: reclamation.id,
				decision: params.body.decision,
				responseText: params.body.responseText,
				refundApprovedKopecks: params.body.refundApprovedKopecks,
				reworkOffered: params.body.reworkOffered,
			}),
		})
		.returning();

	if (!doc) {
		throw new MedLegalDomainError(
			500,
			"FormalResponseDocFailed",
			"Не удалось сформировать ответ на претензию.",
		);
	}

	if (params.body.sendChannel === "sms") {
		await enqueueMessage(
			{
				organizationId: params.organizationId,
				patientId: reclamation.patientId,
				channel: "sms",
				intent: "transactional_reply",
				scope: "service",
				body: "Официальный ответ клиники на ваше обращение сформирован и доступен для получения.",
				dedupeKey: `reclamation-response:${reclamation.id}`,
			},
			tx,
		);
	}

	const nextStatus = "resolved";

	const [updated] = await tx
		.update(patientReclamations)
		.set({
			status: nextStatus,
			formalResponseDocumentId: doc.id,
			formalResponseSentAt: now,
			formalResponseDecision: params.body.decision,
			refundApprovedKopecks: BigInt(params.body.refundApprovedKopecks),
			zozppDeadlineAt: deadline,
			resolvedAt: now,
			updatedAt: now,
		})
		.where(
			and(
				eq(patientReclamations.organizationId, params.organizationId),
				eq(patientReclamations.id, reclamation.id),
			),
		)
		.returning();

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "patient_reclamation",
			entityId: reclamation.id,
			action: "reclamation.formal_response_issued",
			reason: `${params.body.decision}:${params.body.refundApprovedKopecks}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return {
		reclamation: updated ?? reclamation,
		document: doc,
		zozppDeadlineAt: deadline.toISOString(),
	};
}
