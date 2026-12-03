/**
 * trainingSandboxIsolation.ts — Централизованные SQL-предикаты и проверки
 * строгой изоляции учебной песочницы (`isTrainingSandbox = true`).
 *
 * Учебные пациенты, визиты, записи, планы лечения и черновики счетов
 * не должны попадать в финансовый P&L, управленческую аналитику,
 * расчёт зарплаты врачей, сверку леджера и очередь фискализации ККТ.
 */

import { type SQL, and, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	cashOperations,
	egiszOutbox,
	fiscalReceiptQueue,
	inventoryTransactions,
	labOrders,
	patientInvoices,
	patients,
	payments,
	treatmentItems,
	treatmentPlans,
	visits,
} from "../../db/schema.js";

export function isNotSandboxPatientSql(): SQL {
	return eq(patients.isTrainingSandbox, false);
}

export function isNotSandboxAppointmentSql(): SQL {
	return sql`(${appointments.isTrainingSandbox} = false and (${appointments.patientId} is null or not exists (select 1 from patients p_sb where p_sb.id = ${appointments.patientId} and p_sb.is_training_sandbox = true)))`;
}

export function isNotSandboxVisitSql(): SQL {
	return sql`(${visits.isTrainingSandbox} = false and not exists (select 1 from patients p_sb where p_sb.id = ${visits.patientId} and p_sb.is_training_sandbox = true))`;
}

export function isNotSandboxInvoiceSql(): SQL {
	return sql`(${patientInvoices.isTrainingSandbox} = false and not exists (select 1 from patients p_sb where p_sb.id = ${patientInvoices.patientId} and p_sb.is_training_sandbox = true))`;
}

export function isNotSandboxPaymentSql(): SQL {
	return sql`(
		not exists (select 1 from patients p_sb where p_sb.id = ${payments.patientId} and p_sb.is_training_sandbox = true)
		and (${payments.visitId} is null or not exists (select 1 from visits v_sb where v_sb.id = ${payments.visitId} and v_sb.is_training_sandbox = true))
		and (${payments.invoiceId} is null or not exists (select 1 from patient_invoices pi_sb where pi_sb.id = ${payments.invoiceId} and pi_sb.is_training_sandbox = true))
		and (${payments.documentId} is null or not exists (select 1 from patient_invoices pi_sb2 where pi_sb2.id = ${payments.documentId} and pi_sb2.is_training_sandbox = true))
	)`;
}

export function isNotSandboxTreatmentItemSql(): SQL {
	return sql`(${treatmentItems.visitId} is null or not exists (select 1 from visits v_sb join patients p_sb on p_sb.id = v_sb.patient_id where v_sb.id = ${treatmentItems.visitId} and (v_sb.is_training_sandbox = true or p_sb.is_training_sandbox = true)))`;
}

export function isNotSandboxTreatmentPlanSql(): SQL {
	return sql`not exists (select 1 from patients p_sb where p_sb.id = ${treatmentPlans.patientId} and p_sb.is_training_sandbox = true)`;
}

export function isNotSandboxLabOrderSql(): SQL {
	return sql`not exists (select 1 from patients p_sb where p_sb.id = ${labOrders.patientId} and p_sb.is_training_sandbox = true)`;
}

export function isNotSandboxCashOperationSql(): SQL {
	return sql`(
		(${cashOperations.patientId} is null or not exists (select 1 from patients p_sb where p_sb.id = ${cashOperations.patientId} and p_sb.is_training_sandbox = true))
		and (${cashOperations.invoiceId} is null or not exists (select 1 from patient_invoices pi_sb where pi_sb.id = ${cashOperations.invoiceId} and pi_sb.is_training_sandbox = true))
	)`;
}

export function isNotSandboxInventoryTransactionSql(): SQL {
	return sql`(${inventoryTransactions.visitId} is null or not exists (select 1 from visits v_sb where v_sb.id = ${inventoryTransactions.visitId} and v_sb.is_training_sandbox = true))`;
}

export function isNotSandboxFiscalQueueSql(): SQL {
	return sql`(
		coalesce(${fiscalReceiptQueue.payloadJson}->>'isTrainingSandbox', 'false') <> 'true'
		and (${fiscalReceiptQueue.visitId} is null or not exists (select 1 from visits v_sb where v_sb.id = ${fiscalReceiptQueue.visitId} and v_sb.is_training_sandbox = true))
		and (${fiscalReceiptQueue.paymentId} is null or not exists (
			select 1 from payments pay_sb
			left join patients p_sb on p_sb.id = pay_sb.patient_id
			left join visits v_sb2 on v_sb2.id = pay_sb.visit_id
			left join patient_invoices pi_sb on pi_sb.id = coalesce(pay_sb.invoice_id, pay_sb.document_id)
			where pay_sb.id = ${fiscalReceiptQueue.paymentId}
				and (coalesce(p_sb.is_training_sandbox, false) = true or coalesce(v_sb2.is_training_sandbox, false) = true or coalesce(pi_sb.is_training_sandbox, false) = true)
		))
		and ((${fiscalReceiptQueue.payloadJson}->>'patientId') is null or not exists (
			select 1 from patients p_sb3
			where p_sb3.id::text = ${fiscalReceiptQueue.payloadJson}->>'patientId'
				and p_sb3.is_training_sandbox = true
		))
	)`;
}

export function isNotSandboxEgiszOutboxSql(): SQL {
	return sql`(
		(${egiszOutbox.patientId} is null or not exists (select 1 from patients p_sb where p_sb.id = ${egiszOutbox.patientId} and p_sb.is_training_sandbox = true))
		and (${egiszOutbox.visitId} is null or not exists (select 1 from visits v_sb where v_sb.id = ${egiszOutbox.visitId} and v_sb.is_training_sandbox = true))
	)`;
}

export async function isTrainingSandboxRecordInTx(
	tx: Pick<TenantDb, "select">,
	orgId: string,
	target: {
		patientId?: string | null | undefined;
		visitId?: string | null | undefined;
		paymentId?: string | null | undefined;
		invoiceId?: string | null | undefined;
	},
): Promise<boolean> {
	if (target.patientId) {
		const [row] = await tx
			.select({ isTrainingSandbox: patients.isTrainingSandbox })
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.id, target.patientId)))
			.limit(1);
		if (row?.isTrainingSandbox) return true;
	}
	if (target.visitId) {
		const [row] = await tx
			.select({
				isTrainingSandbox: visits.isTrainingSandbox,
				patientId: visits.patientId,
			})
			.from(visits)
			.where(and(eq(visits.organizationId, orgId), eq(visits.id, target.visitId)))
			.limit(1);
		if (row?.isTrainingSandbox) return true;
		if (row?.patientId) {
			const [pat] = await tx
				.select({ isTrainingSandbox: patients.isTrainingSandbox })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, row.patientId)))
				.limit(1);
			if (pat?.isTrainingSandbox) return true;
		}
	}
	if (target.invoiceId) {
		const [inv] = await tx
			.select({ isTrainingSandbox: patientInvoices.isTrainingSandbox })
			.from(patientInvoices)
			.where(and(eq(patientInvoices.organizationId, orgId), eq(patientInvoices.id, target.invoiceId)))
			.limit(1);
		if (inv?.isTrainingSandbox) return true;
	}
	if (target.paymentId) {
		const [pay] = await tx
			.select({
				patientId: payments.patientId,
				visitId: payments.visitId,
				invoiceId: payments.invoiceId,
				documentId: payments.documentId,
			})
			.from(payments)
			.where(and(eq(payments.organizationId, orgId), eq(payments.id, target.paymentId)))
			.limit(1);
		if (pay) {
			return await isTrainingSandboxRecordInTx(tx, orgId, {
				patientId: pay.patientId,
				visitId: pay.visitId,
				invoiceId: pay.invoiceId ?? pay.documentId,
			});
		}
	}
	return false;
}
