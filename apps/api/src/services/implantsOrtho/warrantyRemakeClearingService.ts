import { toExactKopecks } from "@dental/shared";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	clinics,
	interBranchClearingEntries,
	labOrderRevisions,
	labOrders,
	organizations,
	patients,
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
	if (!Number.isSafeInteger(amountKopecks) || amountKopecks <= 0) {
		throw new ImplantOrthoDomainError(
			400,
			"InvalidClearingAmount",
			"Сумма межфилиальной перевыставленной гарантийной переделки должна быть > 0 копеек.",
		);
	}
	const amountKopecksBigInt = BigInt(amountKopecks);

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
		.select({
			id: labOrderRevisions.id,
			labOrderId: labOrderRevisions.labOrderId,
			stage: labOrderRevisions.stage,
			faultParty: labOrderRevisions.faultParty,
			deltaCostKopecks: labOrderRevisions.deltaCostKopecks,
		})
		.from(labOrderRevisions)
		.where(
			and(
				eq(labOrderRevisions.organizationId, organizationId),
				eq(labOrderRevisions.id, labRevisionId),
			),
		)
		.orderBy(asc(labOrderRevisions.id))
		.for("update")
		.limit(1);

	if (!revisionRow) {
		throw new ImplantOrthoDomainError(
			404,
			"LabRevisionNotFound",
			"Ревизия заказа ЗТЛ не найдена в организации.",
		);
	}

	if (revisionRow.faultParty === "lab") {
		throw new ImplantOrthoDomainError(
			422,
			"LabFaultNoBranchClearing",
			"Переделка по вине зуботехнической лаборатории выполняется бесплатно (0 ₽) и не подлежит межфилиальному клирингу.",
		);
	}

	const [parentOrder] = await tx
		.select({
			id: labOrders.id,
			labCostKopecks: labOrders.labCostKopecks,
			priceKopecks: labOrders.priceKopecks,
			isWarranty: labOrders.isWarranty,
			warrantyLiabilityType: labOrders.warrantyLiabilityType,
		})
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, revisionRow.labOrderId),
			),
		)
		.orderBy(asc(labOrders.id))
		.for("update")
		.limit(1);

	if (revisionRow.deltaCostKopecks > 0n && amountKopecksBigInt > revisionRow.deltaCostKopecks) {
		throw new ImplantOrthoDomainError(
			400,
			"ClearingAmountExceedsRevisionCost",
			"Сумма клиринга не может превышать стоимость переделываемой ревизии ЗТЛ.",
		);
	}
	if (
		revisionRow.deltaCostKopecks === 0n &&
		parentOrder &&
		parentOrder.labCostKopecks > 0n &&
		amountKopecksBigInt > parentOrder.labCostKopecks
	) {
		throw new ImplantOrthoDomainError(
			400,
			"ClearingAmountExceedsOrderCost",
			"Сумма клиринга не может превышать себестоимость исходного наряда ЗТЛ.",
		);
	}

	// Анти-дубль клиринга (защита от Promise.all и повторных проводок по одной ревизии)
	const [existingEntry] = await tx
		.select()
		.from(interBranchClearingEntries)
		.where(
			and(
				eq(interBranchClearingEntries.organizationId, organizationId),
				eq(interBranchClearingEntries.labRevisionId, labRevisionId),
				eq(interBranchClearingEntries.kind, "warranty_remake_recharge"),
				ne(interBranchClearingEntries.status, "voided"),
				ne(interBranchClearingEntries.status, "cancelled"),
			),
		)
		.orderBy(asc(interBranchClearingEntries.id))
		.limit(1);

	if (existingEntry) {
		if (idempotencyKey && existingEntry.idempotencyKey === idempotencyKey) {
			return {
				id: existingEntry.id,
				organizationId: existingEntry.organizationId,
				fromClinicId: existingEntry.fromClinicId,
				toClinicId: existingEntry.toClinicId,
				patientId: existingEntry.patientId,
				kind: existingEntry.kind,
				amountKopecks: toExactKopecks(existingEntry.amountKopecks),
				sourceLegalInn: existingEntry.sourceLegalInn,
				targetLegalInn: existingEntry.targetLegalInn,
				labRevisionId: existingEntry.labRevisionId,
				responsibleDoctorUserId: existingEntry.responsibleDoctorUserId,
				status: existingEntry.status,
				notes: existingEntry.notes,
				createdAt: existingEntry.createdAt.toISOString(),
			};
		}
		throw new ImplantOrthoDomainError(
			409,
			"WarrantyClearingAlreadyPosted",
			"Межфилиальный клиринг по этой ревизии гарантийной переделки уже проведён.",
		);
	}

	if (patientId) {
		const [patientRow] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, patientId),
				),
			)
			.limit(1);
		if (!patientRow) {
			throw new ImplantOrthoDomainError(
				404,
				"PatientNotFound",
				"Пациент не найден в организации.",
			);
		}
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
			amountKopecks: amountKopecksBigInt,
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
