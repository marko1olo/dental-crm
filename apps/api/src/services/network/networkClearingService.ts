import type { AdvanceTransferBody, ClearingEntryKind } from "@dental/shared";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
	encodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import type { TenantDb } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	clinics,
	interBranchClearingEntries,
	organizations,
	patients,
} from "../../db/schema.js";
import { assertAccountingPeriodOpen } from "../finance/accountingPeriodsService.js";
import {
	NetworkDomainError,
	resolveClinicLegalInnInTx,
	toExactIntKopecks,
} from "./networkHelpers.js";

export interface AdvanceTransferResult {
	entry: {
		id: string;
		fromClinicId: string;
		toClinicId: string;
		patientId: string;
		amountKopecks: number;
		sourceLegalInn: string;
		targetLegalInn: string;
		kind: string;
		status: string;
		createdAt: string;
	};
	transferredFromRows: number;
	targetTaggingId: string;
	remainingSourceBalanceKopecks: number;
}

export async function transferPatientAdvanceInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		idempotencyKey: string | null;
		body: AdvanceTransferBody;
	},
): Promise<AdvanceTransferResult> {
	const { fromClinicId, toClinicId, patientId, amountKopecks, notes } = params.body;
	if (fromClinicId === toClinicId) {
		throw new NetworkDomainError(
			400,
			"SameClinicTransfer",
			"Филиал-отправитель и филиал-получатель должны различаться.",
		);
	}

	await assertAccountingPeriodOpen(tx, params.organizationId, new Date());

	const [orgRow] = await tx
		.select({ inn: organizations.inn })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);

	// Блокируем филиалы в детерминированном порядке id ASC (защита от 40P01)
	const lockedClinics = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			legalInn: clinics.legalInn,
		})
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, params.organizationId),
				inArray(clinics.id, [fromClinicId, toClinicId]),
			),
		)
		.orderBy(asc(clinics.id))
		.for("update");

	const fromClinic = lockedClinics.find((c) => c.id === fromClinicId);
	const toClinic = lockedClinics.find((c) => c.id === toClinicId);
	if (!fromClinic || !toClinic) {
		throw new NetworkDomainError(
			404,
			"ClinicNotFound",
			"Один из выбранных филиалов не найден в организации.",
		);
	}

	const [patientRow] = await tx
		.select({ id: patients.id, fullName: patients.fullName })
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				eq(patients.id, patientId),
			),
		)
		.orderBy(asc(patients.id))
		.for("no key update");

	if (!patientRow) {
		throw new NetworkDomainError(
			404,
			"PatientNotFound",
			`Пациент ${patientId} не найден.`,
		);
	}

	const sourceLegalInn = await resolveClinicLegalInnInTx(
		tx,
		params.organizationId,
		fromClinicId,
		fromClinic.legalInn,
		orgRow?.inn,
	);
	const targetLegalInn = await resolveClinicLegalInnInTx(
		tx,
		params.organizationId,
		toClinicId,
		toClinic.legalInn,
		orgRow?.inn,
	);

	// Фискальный контроль: межфилиальный зачёт аванса допустим строго в рамках одного ИНН
	if (!sourceLegalInn || !targetLegalInn || sourceLegalInn !== targetLegalInn) {
		throw new NetworkDomainError(
			422,
			"InnMismatchAdvanceTransfer",
			`Перенос аванса между филиалами с разными ИНН невозможен (источник: ${sourceLegalInn ?? "не задан"}, получатель: ${targetLegalInn ?? "не задан"}). Оформите возврат и новый приход.`,
		);
	}

	// Блокируем доступные авансовые строки пациента в порядке id ASC
	const lockedTaggings = await tx
		.select()
		.from(advanceDepositTaggings)
		.where(
			and(
				eq(advanceDepositTaggings.organizationId, params.organizationId),
				eq(advanceDepositTaggings.patientId, patientId),
				inArray(advanceDepositTaggings.allocationStatus, ["pinned", "unallocated"]),
			),
		)
		.orderBy(asc(advanceDepositTaggings.id))
		.for("update");

	const sourceTaggedRows = lockedTaggings.filter(
		(row) =>
			row.taggedTargetType === "clinic" && row.taggedTargetName === fromClinicId,
	);
	const generalPoolRows = lockedTaggings.filter(
		(row) =>
			!(row.taggedTargetType === "clinic" && row.taggedTargetName === fromClinicId) &&
			!(row.taggedTargetType === "clinic" && row.taggedTargetName === toClinicId),
	);
	const eligibleRows = [...sourceTaggedRows, ...generalPoolRows];

	let availableKopecks = 0;
	for (const row of eligibleRows) {
		availableKopecks += Math.max(0, toExactIntKopecks(row.depositAmountKopecks));
	}

	if (availableKopecks < amountKopecks) {
		throw new NetworkDomainError(
			409,
			"InsufficientAdvanceBalance",
			`Недостаточно свободного аванса для переноса: доступно ${availableKopecks} коп., запрошено ${amountKopecks} коп.`,
		);
	}

	let remainingToDebit = amountKopecks;
	let transferredFromRows = 0;
	for (const row of eligibleRows) {
		if (remainingToDebit <= 0) break;
		const rowBalance = Math.max(0, toExactIntKopecks(row.depositAmountKopecks));
		if (rowBalance <= 0) continue;

		const take = Math.min(rowBalance, remainingToDebit);
		const left = rowBalance - take;
		remainingToDebit -= take;
		transferredFromRows += 1;

		if (left === 0) {
			await tx
				.update(advanceDepositTaggings)
				.set({
					depositAmountKopecks: 0n,
					allocationStatus: "transferred",
				})
				.where(eq(advanceDepositTaggings.id, row.id));
		} else {
			await tx
				.update(advanceDepositTaggings)
				.set({
					depositAmountKopecks: BigInt(left),
				})
				.where(eq(advanceDepositTaggings.id, row.id));
		}
	}

	const [targetTagging] = await tx
		.insert(advanceDepositTaggings)
		.values({
			organizationId: params.organizationId,
			patientId,
			patientName: patientRow.fullName,
			depositAmountKopecks: BigInt(amountKopecks),
			taggedTargetType: "clinic",
			taggedTargetName: toClinicId,
			allocationStatus: "pinned",
		})
		.returning();

	if (!targetTagging) {
		throw new Error("Не удалось создать привязку перенесённого аванса.");
	}

	const [clearingEntry] = await tx
		.insert(interBranchClearingEntries)
		.values({
			organizationId: params.organizationId,
			fromClinicId,
			toClinicId,
			patientId,
			kind: "advance_transfer",
			amountKopecks: BigInt(amountKopecks),
			sourceLegalInn,
			targetLegalInn,
			status: "posted",
			idempotencyKey: params.idempotencyKey,
			notes: notes ?? `Перенос аванса: ${fromClinic.name} -> ${toClinic.name}`,
			createdByUserId: params.actorUserId,
		})
		.returning();

	if (!clearingEntry) {
		throw new Error("Не удалось зафиксировать запись межфилиального клиринга.");
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "inter_branch_clearing_entry",
			entityId: clearingEntry.id,
			action: "transfer_patient_advance",
			actorUserId: params.actorUserId,
			reason: `Перенос аванса ${amountKopecks} коп. (${fromClinicId} -> ${toClinicId})`,
		},
		tx,
	);

	return {
		entry: {
			id: clearingEntry.id,
			fromClinicId: clearingEntry.fromClinicId,
			toClinicId: clearingEntry.toClinicId,
			patientId,
			amountKopecks: toExactIntKopecks(clearingEntry.amountKopecks),
			sourceLegalInn: clearingEntry.sourceLegalInn,
			targetLegalInn: clearingEntry.targetLegalInn,
			kind: clearingEntry.kind,
			status: clearingEntry.status,
			createdAt: clearingEntry.createdAt.toISOString(),
		},
		transferredFromRows,
		targetTaggingId: targetTagging.id,
		remainingSourceBalanceKopecks: availableKopecks - amountKopecks,
	};
}

export async function listClearingEntriesInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		clinicId?: string | undefined;
		patientId?: string | undefined;
		kind?: ClearingEntryKind | undefined;
		afterCursor?: string | undefined;
		limit: number;
	},
) {
	const cursor = decodeTimestampIdCursor(params.afterCursor);
	const conditions = [eq(interBranchClearingEntries.organizationId, params.organizationId)];
	if (params.clinicId) {
		const clinicCond = or(
			eq(interBranchClearingEntries.fromClinicId, params.clinicId),
			eq(interBranchClearingEntries.toClinicId, params.clinicId),
		);
		if (clinicCond) conditions.push(clinicCond);
	}
	if (params.patientId) {
		conditions.push(eq(interBranchClearingEntries.patientId, params.patientId));
	}
	if (params.kind) {
		conditions.push(eq(interBranchClearingEntries.kind, params.kind));
	}
	const keysetCond = buildDescTimestampIdKeysetCondition(
		interBranchClearingEntries.createdAt,
		interBranchClearingEntries.id,
		cursor,
	);
	if (keysetCond) conditions.push(keysetCond);

	const rows = await tx
		.select()
		.from(interBranchClearingEntries)
		.where(and(...conditions))
		.orderBy(
			desc(interBranchClearingEntries.createdAt),
			desc(interBranchClearingEntries.id),
		)
		.limit(params.limit + 1);

	const hasMore = rows.length > params.limit;
	const sliced = hasMore ? rows.slice(0, params.limit) : rows;
	const last = sliced[sliced.length - 1];

	return {
		items: sliced.map((r) => ({
			id: r.id,
			fromClinicId: r.fromClinicId,
			toClinicId: r.toClinicId,
			patientId: r.patientId,
			kind: r.kind,
			amountKopecks: toExactIntKopecks(r.amountKopecks),
			sourceLegalInn: r.sourceLegalInn,
			targetLegalInn: r.targetLegalInn,
			status: r.status,
			notes: r.notes,
			createdAt: r.createdAt.toISOString(),
		})),
		nextCursor:
			hasMore && last ? encodeTimestampIdCursor(last.createdAt, last.id) : null,
	};
}
