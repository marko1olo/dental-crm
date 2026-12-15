import { and, asc, desc, eq, or } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	fiscalReceiptQueue,
	interBranchClearingEntries,
	patientAbonements,
	patientAbonementUsages,
	payments,
	payrollClawbackAdjustments,
} from "../../../db/schema.js";
import { parseAbonementStatusFilter } from "./abonement.pure.js";
import {
	AbonementDomainError,
	type AbonementRow,
	type AbonementUsageReversalParams,
	type AbonementUsageRow,
	type DbPaymentMethod,
	type ListPatientAbonementsFilters,
} from "./abonement.types.js";

export async function lockAbonementForUpdateInTx(
	tx: TenantDb,
	orgId: string,
	abonementId: string,
): Promise<AbonementRow> {
	const [abonement] = await tx
		.select()
		.from(patientAbonements)
		.where(
			and(
				eq(patientAbonements.id, abonementId),
				eq(patientAbonements.organizationId, orgId),
			),
		)
		.orderBy(asc(patientAbonements.id))
		.for("update")
		.limit(1);

	if (!abonement) {
		throw new AbonementDomainError(404, "AbonementNotFound", "Абонемент не найден");
	}
	return abonement;
}

export async function insertPaymentAndFiscalReceiptInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		clinicId: string;
		patientId: string;
		parentPaymentId?: string | null | undefined;
		amountKopecks: bigint;
		method: DbPaymentMethod;
		status: "paid" | "refunded";
		clientMutationId: string;
		note: string;
		receiptClientMutationId: string;
		receiptType: "income" | "income_return";
		receiptPayloadJson: Record<string, unknown>;
	},
): Promise<string | null> {
	const [paymentRow] = await tx
		.insert(payments)
		.values({
			organizationId: params.orgId,
			clinicId: params.clinicId,
			patientId: params.patientId,
			...(params.parentPaymentId !== undefined
				? { parentPaymentId: params.parentPaymentId }
				: { visitId: null }),
			amountKopecks: params.amountKopecks,
			method: params.method,
			status: params.status,
			clientMutationId: params.clientMutationId,
			note: params.note,
		})
		.returning({ id: payments.id });

	if (paymentRow) {
		await tx.insert(fiscalReceiptQueue).values({
			organizationId: params.orgId,
			paymentId: paymentRow.id,
			clientMutationId: params.receiptClientMutationId.replace(
				"{paymentId}",
				paymentRow.id,
			),
			receiptType: params.receiptType,
			status: "pending_print",
			payloadJson: params.receiptPayloadJson,
		});
	}

	return paymentRow?.id ?? null;
}

export async function insertInterBranchClearingInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		fromClinicId: string;
		toClinicId: string;
		sourceLegalInn: string;
		targetLegalInn: string;
		patientId: string;
		amountKopecks: bigint;
		idempotencyKey: string;
		notes: string;
	},
): Promise<string | null> {
	const [clearing] = await tx
		.insert(interBranchClearingEntries)
		.values({
			organizationId: params.orgId,
			fromClinicId: params.fromClinicId,
			toClinicId: params.toClinicId,
			sourceLegalInn: params.sourceLegalInn,
			targetLegalInn: params.targetLegalInn,
			kind: "advance_transfer",
			patientId: params.patientId,
			amountKopecks: params.amountKopecks,
			idempotencyKey: params.idempotencyKey,
			status: "posted",
			notes: params.notes,
		})
		.returning({ id: interBranchClearingEntries.id });
	return clearing?.id ?? null;
}

export async function findActiveUsagesForCancelInTx(
	tx: TenantDb,
	orgId: string,
	params: AbonementUsageReversalParams,
): Promise<AbonementUsageRow[]> {
	const conditions = [
		eq(patientAbonementUsages.organizationId, orgId),
		eq(patientAbonementUsages.isReversed, false),
	];
	if (params.visitId && params.appointmentId) {
		const visitOrAppointment = or(
			eq(patientAbonementUsages.visitId, params.visitId),
			eq(patientAbonementUsages.appointmentId, params.appointmentId),
		);
		if (visitOrAppointment) {
			conditions.push(visitOrAppointment);
		}
	} else if (params.visitId) {
		conditions.push(eq(patientAbonementUsages.visitId, params.visitId));
	} else if (params.appointmentId) {
		conditions.push(eq(patientAbonementUsages.appointmentId, params.appointmentId));
	} else {
		return [];
	}

	return tx
		.select()
		.from(patientAbonementUsages)
		.where(and(...conditions))
		.orderBy(asc(patientAbonementUsages.id))
		.for("update");
}

export async function insertPayrollClawbackAdjustmentInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		doctorId: string;
		originalPaymentId: string;
		sourcePeriodMonth: string;
		targetPeriodMonth: string;
		amountKopecks: bigint;
		reason: string;
	},
): Promise<void> {
	await tx.insert(payrollClawbackAdjustments).values({
		organizationId: params.orgId,
		doctorId: params.doctorId,
		originalPaymentId: params.originalPaymentId,
		sourcePeriodMonth: params.sourcePeriodMonth,
		targetPeriodMonth: params.targetPeriodMonth,
		refundAmountKopecks: params.amountKopecks,
		clawbackAmountKopecks: params.amountKopecks,
		status: "pending",
		reason: params.reason,
	});
}

export async function listPatientAbonementsInTx(
	tx: TenantDb,
	orgId: string,
	filters?: ListPatientAbonementsFilters,
): Promise<AbonementRow[]> {
	const conditions = [eq(patientAbonements.organizationId, orgId)];
	if (filters?.patientId) {
		conditions.push(eq(patientAbonements.patientId, filters.patientId));
	}
	const safeStatus = parseAbonementStatusFilter(filters?.status);
	if (safeStatus) {
		conditions.push(eq(patientAbonements.status, safeStatus));
	}
	return tx
		.select()
		.from(patientAbonements)
		.where(and(...conditions))
		.orderBy(desc(patientAbonements.createdAt))
		.limit(filters?.limit ?? 50);
}
