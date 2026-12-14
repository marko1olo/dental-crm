import { toExactKopecks } from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	clinics,
	interBranchClearingEntries,
	labOrderRevisions,
	organizations,
	users,
} from "../../db/schema.js";
import { assertAccountingPeriodOpen } from "../finance/accountingPeriodsService.js";
import { resolveClinicLegalInnInTx } from "../network/networkHelpers.js";
import { ImplantOrthoDomainError } from "./implantOrthoErrors.js";

/**
 * Создаёт межфилиальную клиринговую проводку гарантийной переделки (`warranty_remake_recharge`)
 * с привязкой к ревизии ЗТЛ (`lab_revision_id`) и ответственному врачу (`responsible_doctor_user_id`).
 */
export async function recordWarrantyRemakeClearingRechargeInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		fromClinicId: string;
		toClinicId: string;
		patientId: string | null;
		labRevisionId: string;
		responsibleDoctorUserId: string | null;
		amountKopecks: number;
		idempotencyKey: string | null;
		notes?: string | null | undefined;
	},
) {
	const {
		organizationId,
		actorUserId,
		fromClinicId,
		toClinicId,
		patientId,
		labRevisionId,
		responsibleDoctorUserId,
		amountKopecks,
		idempotencyKey,
		notes,
	} = params;

	if (fromClinicId === toClinicId) {
		throw new ImplantOrthoDomainError(
			400,
			"SameClinicClearing",
			"Филиал-отправитель и филиал-получатель клиринга должны различаться.",
		);
	}
	if (!Number.isInteger(amountKopecks) || amountKopecks <= 0) {
		throw new ImplantOrthoDomainError(
			400,
			"InvalidClearingAmount",
			"Сумма межфилиальной перевыставленной гарантийной переделки должна быть > 0 копеек.",
		);
	}

	await assertAccountingPeriodOpen(tx, organizationId, new Date());

	const [orgRow] = await tx
		.select({ inn: organizations.inn })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const lockedClinics = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			legalInn: clinics.legalInn,
		})
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, organizationId),
				inArray(clinics.id, [fromClinicId, toClinicId]),
			),
		)
		.orderBy(asc(clinics.id))
		.for("update");

	const fromClinic = lockedClinics.find((c) => c.id === fromClinicId);
	const toClinic = lockedClinics.find((c) => c.id === toClinicId);
	if (!fromClinic || !toClinic) {
		throw new ImplantOrthoDomainError(
			404,
			"ClinicNotFound",
			"Один из филиалов клиринговой проводки не найден.",
		);
	}

	const [revisionRow] = await tx
		.select({ id: labOrderRevisions.id, stage: labOrderRevisions.stage })
		.from(labOrderRevisions)
		.where(
			and(
				eq(labOrderRevisions.organizationId, organizationId),
				eq(labOrderRevisions.id, labRevisionId),
			),
		)
		.limit(1);

	if (!revisionRow) {
		throw new ImplantOrthoDomainError(
			404,
			"LabRevisionNotFound",
			"Ревизия заказа ЗТЛ не найдена в организации.",
		);
	}

	if (responsibleDoctorUserId) {
		const [doc] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					eq(users.id, responsibleDoctorUserId),
				),
			)
			.limit(1);
		if (!doc) {
			throw new ImplantOrthoDomainError(
				404,
				"ResponsibleDoctorNotFound",
				"Ответственный врач не найден в организации.",
			);
		}
	}

	const sourceLegalInn =
		(await resolveClinicLegalInnInTx(
			tx,
			organizationId,
			fromClinic.id,
			fromClinic.legalInn,
			orgRow?.inn ?? null,
		)) ?? "";
	const targetLegalInn =
		(await resolveClinicLegalInnInTx(
			tx,
			organizationId,
			toClinic.id,
			toClinic.legalInn,
			orgRow?.inn ?? null,
		)) ?? "";

	const [entry] = await tx
		.insert(interBranchClearingEntries)
		.values({
			organizationId,
			fromClinicId,
			toClinicId,
			patientId,
			kind: "warranty_remake_recharge",
			amountKopecks: BigInt(amountKopecks),
			sourceLegalInn,
			targetLegalInn,
			status: "posted",
			idempotencyKey,
			notes:
				notes ??
				`Межфилиальная компенсация гарантийной переделки: ${fromClinic.name} -> ${toClinic.name}`,
			labRevisionId,
			responsibleDoctorUserId,
			createdByUserId: actorUserId,
		})
		.returning();

	if (!entry) {
		throw new ImplantOrthoDomainError(
			500,
			"ClearingInsertFailed",
			"Не удалось создать межфилиальную клиринговую проводку.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "inter_branch_clearing_entry",
			entityId: entry.id,
			action: "inter_branch_clearing.warranty_remake_recharge",
			reason: notes ?? `Перевыставление гарантийной переделки (ревизия ${labRevisionId})`,
			actorUserId,
		},
		tx,
	);

	return {
		id: entry.id,
		organizationId: entry.organizationId,
		fromClinicId: entry.fromClinicId,
		toClinicId: entry.toClinicId,
		patientId: entry.patientId,
		kind: entry.kind,
		amountKopecks: toExactKopecks(entry.amountKopecks),
		sourceLegalInn: entry.sourceLegalInn,
		targetLegalInn: entry.targetLegalInn,
		labRevisionId: entry.labRevisionId,
		responsibleDoctorUserId: entry.responsibleDoctorUserId,
		status: entry.status,
		notes: entry.notes,
		createdAt: entry.createdAt.toISOString(),
	};
}
