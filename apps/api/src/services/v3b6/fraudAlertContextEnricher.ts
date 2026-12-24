import { parseStrictFiniteNumber } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	acquiringShiftReconciliations,
	appointments,
	cashBoxShifts,
	type clinicAnomalyAlerts,
	inventoryTransactions,
	invoiceItems,
	patientInvoices,
	patients,
	payments,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";

export type RawFraudAuditAlertRow = typeof clinicAnomalyAlerts.$inferSelect;

export interface EnrichedFraudAuditAlert extends RawFraudAuditAlertRow {
	readonly patientId: string | null;
	readonly patientName: string | null;
	readonly doctorName: string | null;
	readonly occurredAt: string | null;
	readonly entityTitle: string | null;
	readonly visitId: string | null;
	readonly invoiceId: string | null;
	readonly shiftId: string | null;
}

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PAYMENT_METHOD_LABELS_RU: Readonly<Record<string, string>> = {
	cash: "наличные",
	card: "карта",
	sbp: "СБП",
	deposit: "аванс",
	bank_transfer: "безналичный перевод",
	insurance: "ДМС",
};

const ACQUIRING_PROVIDER_LABELS_RU: Readonly<Record<string, string>> = {
	sberbank: "Сбербанк",
	tbank: "Т-Банк",
	tinkoff: "Т-Банк",
	alfa: "Альфа-Банк",
	vtb: "ВТБ",
	yookassa: "ЮKassa",
};

function readUuid(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return UUID_RE.test(trimmed) ? trimmed : null;
}

function readNonEmptyString(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function readFiniteNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		return parseStrictFiniteNumber(value);
	}
	return null;
}

function toIsoTimestamp(value: Date | string | null | undefined): string | null {
	if (!value) return null;
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? null : value.toISOString();
	}
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function readEvidenceRecord(
	evidence: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
	return evidence && typeof evidence === "object" ? evidence : {};
}

/**
 * Пакетное обогащение сигналов контроля рисков (0 N+1, строго внутри `tx` под FORCE RLS).
 * Подтягивает реальные ФИО пациента/врача, время события, название сущности и ID для прямого перехода.
 */
export async function enrichFraudAuditAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	rows: readonly RawFraudAuditAlertRow[],
): Promise<EnrichedFraudAuditAlert[]> {
	if (rows.length === 0) return [];

	const appointmentIdSet = new Set<string>();
	const visitIdSet = new Set<string>();
	const paymentIdSet = new Set<string>();
	const invoiceItemIdSet = new Set<string>();
	const shiftIdSet = new Set<string>();
	const invTxIdSet = new Set<string>();
	const reconIdSet = new Set<string>();
	const patientIdSet = new Set<string>();
	const userIdSet = new Set<string>();

	for (const row of rows) {
		const ev = readEvidenceRecord(row.evidence);
		const entityId = readUuid(row.entityId);
		const actorId = readUuid(row.actorUserId);
		if (actorId) userIdSet.add(actorId);

		const evPatientId = readUuid(ev.patientId);
		if (evPatientId) patientIdSet.add(evPatientId);

		const evVisitId = readUuid(ev.visitId);
		if (evVisitId) visitIdSet.add(evVisitId);

		const evShiftId = readUuid(ev.shiftId);
		if (evShiftId) shiftIdSet.add(evShiftId);

		if (!entityId) continue;
		switch (row.entityType) {
			case "appointment":
				appointmentIdSet.add(entityId);
				break;
			case "visit":
				visitIdSet.add(entityId);
				break;
			case "payment":
				paymentIdSet.add(entityId);
				break;
			case "invoice_item":
				invoiceItemIdSet.add(entityId);
				break;
			case "cash_box_shift":
				shiftIdSet.add(entityId);
				break;
			case "inventory_transaction":
				invTxIdSet.add(entityId);
				break;
			case "acquiring_shift_reconciliation":
				reconIdSet.add(entityId);
				break;
			default:
				break;
		}
	}

	// 1. Inventory transactions (may reveal visitId + userId)
	const invTxMap = new Map<
		string,
		{
			readonly visitId: string | null;
			readonly userId: string | null;
			readonly createdAt: Date;
			readonly notes: string | null;
		}
	>();
	if (invTxIdSet.size > 0) {
		const invRows = await tx
			.select({
				id: inventoryTransactions.id,
				visitId: inventoryTransactions.visitId,
				userId: inventoryTransactions.userId,
				createdAt: inventoryTransactions.createdAt,
				notes: inventoryTransactions.notes,
			})
			.from(inventoryTransactions)
			.where(
				and(
					eq(inventoryTransactions.organizationId, organizationId),
					inArray(inventoryTransactions.id, Array.from(invTxIdSet)),
				),
			);
		for (const item of invRows) {
			invTxMap.set(item.id, item);
			if (item.visitId) visitIdSet.add(item.visitId);
			if (item.userId) userIdSet.add(item.userId);
		}
	}

	// 2. Payments (may reveal patientId + visitId + invoiceId)
	const paymentMap = new Map<
		string,
		{
			readonly patientId: string;
			readonly visitId: string | null;
			readonly invoiceId: string | null;
			readonly paidAt: Date;
			readonly method: string;
			readonly status: string;
		}
	>();
	if (paymentIdSet.size > 0) {
		const payRows = await tx
			.select({
				id: payments.id,
				patientId: payments.patientId,
				visitId: payments.visitId,
				invoiceId: payments.invoiceId,
				paidAt: payments.paidAt,
				method: payments.method,
				status: payments.status,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					inArray(payments.id, Array.from(paymentIdSet)),
				),
			);
		for (const p of payRows) {
			paymentMap.set(p.id, p);
			patientIdSet.add(p.patientId);
			if (p.visitId) visitIdSet.add(p.visitId);
		}
	}

	// 3. Invoice items + parent invoice (patientId + visitId + invoiceId)
	const invoiceItemMap = new Map<
		string,
		{
			readonly invoiceId: string;
			readonly name: string;
			readonly discountPercent: string;
			readonly createdAt: Date;
			readonly patientId: string | null;
			readonly visitId: string | null;
		}
	>();
	if (invoiceItemIdSet.size > 0) {
		const itemRows = await tx
			.select({
				id: invoiceItems.id,
				invoiceId: invoiceItems.invoiceId,
				name: invoiceItems.name,
				discountPercent: invoiceItems.discountPercent,
				createdAt: invoiceItems.createdAt,
				patientId: patientInvoices.patientId,
				visitId: patientInvoices.visitId,
			})
			.from(invoiceItems)
			.leftJoin(
				patientInvoices,
				and(
					eq(patientInvoices.id, invoiceItems.invoiceId),
					eq(patientInvoices.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(invoiceItems.organizationId, organizationId),
					inArray(invoiceItems.id, Array.from(invoiceItemIdSet)),
				),
			);
		for (const item of itemRows) {
			invoiceItemMap.set(item.id, item);
			if (item.patientId) patientIdSet.add(item.patientId);
			if (item.visitId) visitIdSet.add(item.visitId);
		}
	}

	// 4. Visits (reveal patientId + appointmentId + signedAt) & diaries (reveal doctorId)
	const visitMap = new Map<
		string,
		{
			readonly patientId: string;
			readonly appointmentId: string | null;
			readonly signedAt: Date | null;
			readonly createdAt: Date;
			readonly diagnosis: string | null;
		}
	>();
	const visitDiaryDoctorMap = new Map<string, string>();
	if (visitIdSet.size > 0) {
		const visitIds = Array.from(visitIdSet);
		const visitRows = await tx
			.select({
				id: visits.id,
				patientId: visits.patientId,
				appointmentId: visits.appointmentId,
				signedAt: visits.signedAt,
				createdAt: visits.createdAt,
				diagnosis: visits.diagnosis,
			})
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					inArray(visits.id, visitIds),
				),
			);
		for (const v of visitRows) {
			visitMap.set(v.id, v);
			patientIdSet.add(v.patientId);
			if (v.appointmentId) appointmentIdSet.add(v.appointmentId);
		}

		const diaryRows = await tx
			.select({
				visitId: visitDiaries.visitId,
				doctorId: visitDiaries.doctorId,
				authorId: visitDiaries.authorId,
			})
			.from(visitDiaries)
			.where(
				and(
					eq(visitDiaries.organizationId, organizationId),
					inArray(visitDiaries.visitId, visitIds),
				),
			);
		for (const d of diaryRows) {
			const docId = d.doctorId ?? d.authorId;
			if (docId && !visitDiaryDoctorMap.has(d.visitId)) {
				visitDiaryDoctorMap.set(d.visitId, docId);
				userIdSet.add(docId);
			}
		}
	}

	// 5. Appointments (reveal patientId + doctorUserId + startsAt)
	const appointmentMap = new Map<
		string,
		{
			readonly patientId: string | null;
			readonly doctorUserId: string | null;
			readonly startsAt: Date;
			readonly reason: string | null;
			readonly clinicalStage: string | null;
		}
	>();
	if (appointmentIdSet.size > 0) {
		const apptRows = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				doctorUserId: appointments.doctorUserId,
				startsAt: appointments.startsAt,
				reason: appointments.reason,
				clinicalStage: appointments.clinicalStage,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					inArray(appointments.id, Array.from(appointmentIdSet)),
				),
			);
		for (const a of apptRows) {
			appointmentMap.set(a.id, a);
			if (a.patientId) patientIdSet.add(a.patientId);
			if (a.doctorUserId) userIdSet.add(a.doctorUserId);
		}
	}

	// 6. Acquiring reconciliations (may reveal cashShiftId)
	const reconMap = new Map<
		string,
		{
			readonly cashShiftId: string | null;
			readonly provider: string;
			readonly reconciliationDate: string;
			readonly createdAt: Date;
		}
	>();
	if (reconIdSet.size > 0) {
		const reconRows = await tx
			.select({
				id: acquiringShiftReconciliations.id,
				cashShiftId: acquiringShiftReconciliations.cashShiftId,
				provider: acquiringShiftReconciliations.provider,
				reconciliationDate: acquiringShiftReconciliations.reconciliationDate,
				createdAt: acquiringShiftReconciliations.createdAt,
			})
			.from(acquiringShiftReconciliations)
			.where(
				and(
					eq(acquiringShiftReconciliations.organizationId, organizationId),
					inArray(acquiringShiftReconciliations.id, Array.from(reconIdSet)),
				),
			);
		for (const r of reconRows) {
			reconMap.set(r.id, r);
			if (r.cashShiftId) shiftIdSet.add(r.cashShiftId);
		}
	}

	// 7. Cash box shifts
	const shiftMap = new Map<
		string,
		{
			readonly shiftNumber: number;
			readonly openedAt: Date;
			readonly closedAt: Date | null;
			readonly openedByUserId: string;
			readonly closedByUserId: string | null;
		}
	>();
	if (shiftIdSet.size > 0) {
		const shiftRows = await tx
			.select({
				id: cashBoxShifts.id,
				shiftNumber: cashBoxShifts.shiftNumber,
				openedAt: cashBoxShifts.openedAt,
				closedAt: cashBoxShifts.closedAt,
				openedByUserId: cashBoxShifts.openedByUserId,
				closedByUserId: cashBoxShifts.closedByUserId,
			})
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, organizationId),
					inArray(cashBoxShifts.id, Array.from(shiftIdSet)),
				),
			);
		for (const s of shiftRows) {
			shiftMap.set(s.id, s);
			if (s.closedByUserId) userIdSet.add(s.closedByUserId);
			if (s.openedByUserId) userIdSet.add(s.openedByUserId);
		}
	}

	// 8. Final batch lookup for patients and staff users (1 query per table, 0 N+1)
	const patientNameMap = new Map<string, string>();
	if (patientIdSet.size > 0) {
		const ptRows = await tx
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					inArray(patients.id, Array.from(patientIdSet)),
				),
			);
		for (const pt of ptRows) {
			const name = pt.fullName.trim();
			if (name) patientNameMap.set(pt.id, name);
		}
	}

	const userNameMap = new Map<string, string>();
	if (userIdSet.size > 0) {
		const userRows = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					inArray(users.id, Array.from(userIdSet)),
				),
			);
		for (const u of userRows) {
			const name = u.fullName.trim();
			if (name) userNameMap.set(u.id, name);
		}
	}

	// 9. Assemble enriched alerts preserving original order
	return rows.map((row) => {
		const ev = readEvidenceRecord(row.evidence);
		const entityId = readUuid(row.entityId);

		let patientId: string | null = readUuid(ev.patientId);
		let doctorUserId: string | null = readUuid(row.actorUserId);
		let occurredAtDate: Date | string | null = null;
		let entityTitle: string | null = null;
		let visitId: string | null = readUuid(ev.visitId);
		let invoiceId: string | null = readUuid(ev.invoiceId);
		let shiftId: string | null = readUuid(ev.shiftId);

		switch (row.entityType) {
			case "appointment": {
				const appt = entityId ? appointmentMap.get(entityId) : undefined;
				if (appt) {
					patientId = appt.patientId ?? patientId;
					doctorUserId = doctorUserId ?? appt.doctorUserId;
					occurredAtDate = appt.startsAt;
					entityTitle =
						readNonEmptyString(appt.reason) ??
						readNonEmptyString(appt.clinicalStage) ??
						"Запись на приём";
				} else {
					entityTitle = "Запись на приём";
				}
				break;
			}
			case "visit": {
				visitId = entityId ?? visitId;
				const visit = entityId ? visitMap.get(entityId) : undefined;
				if (visit) {
					patientId = visit.patientId ?? patientId;
					occurredAtDate = visit.signedAt ?? visit.createdAt;
					const appt = visit.appointmentId
						? appointmentMap.get(visit.appointmentId)
						: undefined;
					doctorUserId =
						doctorUserId ??
						appt?.doctorUserId ??
						(entityId ? (visitDiaryDoctorMap.get(entityId) ?? null) : null);
					const diag = readNonEmptyString(visit.diagnosis);
					entityTitle = diag ? `Приём: ${diag}` : "Завершённый приём";
				} else {
					entityTitle = "Завершённый приём";
				}
				break;
			}
			case "payment": {
				const payment = entityId ? paymentMap.get(entityId) : undefined;
				if (payment) {
					patientId = payment.patientId ?? patientId;
					visitId = payment.visitId ?? visitId;
					invoiceId = payment.invoiceId ?? invoiceId;
					occurredAtDate = payment.paidAt;
					if (!doctorUserId && payment.visitId) {
						const visit = visitMap.get(payment.visitId);
						const appt = visit?.appointmentId
							? appointmentMap.get(visit.appointmentId)
							: undefined;
						doctorUserId =
							appt?.doctorUserId ??
							visitDiaryDoctorMap.get(payment.visitId) ??
							null;
					}
					const methodLabel =
						PAYMENT_METHOD_LABELS_RU[payment.method] ?? payment.method;
					const kindLabel =
						payment.status === "refunded" ? "Возврат" : "Оплата";
					entityTitle = `${kindLabel} (${methodLabel})`;
				} else {
					const evMethod = readNonEmptyString(ev.method);
					const methodLabel = evMethod
						? (PAYMENT_METHOD_LABELS_RU[evMethod] ?? evMethod)
						: null;
					entityTitle = methodLabel ? `Платёж (${methodLabel})` : "Платёж";
				}
				break;
			}
			case "invoice_item": {
				const item = entityId ? invoiceItemMap.get(entityId) : undefined;
				if (item) {
					invoiceId = item.invoiceId;
					patientId = item.patientId ?? patientId;
					visitId = item.visitId ?? visitId;
					occurredAtDate = item.createdAt;
					if (!doctorUserId && item.visitId) {
						const visit = visitMap.get(item.visitId);
						const appt = visit?.appointmentId
							? appointmentMap.get(visit.appointmentId)
							: undefined;
						doctorUserId =
							appt?.doctorUserId ??
							visitDiaryDoctorMap.get(item.visitId) ??
							null;
					}
					const disc = readFiniteNumber(item.discountPercent);
					entityTitle =
						disc !== null && disc > 0
							? `${item.name} (скидка ${Math.round(disc)}%)`
							: item.name;
				} else {
					const evItemName = readNonEmptyString(ev.itemName);
					const disc = readFiniteNumber(ev.discountPercent);
					entityTitle = evItemName
						? disc !== null && disc > 0
							? `${evItemName} (скидка ${Math.round(disc)}%)`
							: evItemName
						: "Позиция счёта";
				}
				break;
			}
			case "cash_box_shift": {
				shiftId = entityId ?? shiftId;
				const shift = entityId ? shiftMap.get(entityId) : undefined;
				if (shift) {
					occurredAtDate = shift.closedAt ?? shift.openedAt;
					doctorUserId =
						doctorUserId ?? shift.closedByUserId ?? shift.openedByUserId;
					entityTitle = `Кассовая смена №${shift.shiftNumber}`;
				} else {
					entityTitle = "Кассовая смена";
				}
				break;
			}
			case "inventory_transaction": {
				const invTx = entityId ? invTxMap.get(entityId) : undefined;
				if (invTx) {
					visitId = invTx.visitId ?? visitId;
					doctorUserId = doctorUserId ?? invTx.userId;
					occurredAtDate = invTx.createdAt;
				}
				if (visitId) {
					const visit = visitMap.get(visitId);
					if (visit) {
						patientId = visit.patientId ?? patientId;
						if (!doctorUserId) {
							const appt = visit.appointmentId
								? appointmentMap.get(visit.appointmentId)
								: undefined;
							doctorUserId =
								appt?.doctorUserId ?? visitDiaryDoctorMap.get(visitId) ?? null;
						}
					}
				}
				const evItemName = readNonEmptyString(ev.itemName);
				entityTitle = evItemName ?? "Списание со склада";
				break;
			}
			case "acquiring_shift_reconciliation": {
				const recon = entityId ? reconMap.get(entityId) : undefined;
				const providerKey =
					recon?.provider ?? readNonEmptyString(ev.provider) ?? "";
				const providerLabel =
					ACQUIRING_PROVIDER_LABELS_RU[providerKey.toLowerCase()] ??
					(providerKey || "эквайринг");
				if (recon) {
					shiftId = recon.cashShiftId ?? shiftId;
					occurredAtDate = recon.createdAt;
					const shift = recon.cashShiftId
						? shiftMap.get(recon.cashShiftId)
						: undefined;
					if (shift) {
						doctorUserId =
							doctorUserId ?? shift.closedByUserId ?? shift.openedByUserId;
					}
					entityTitle = `Сверка терминала ${providerLabel} за ${recon.reconciliationDate}`;
				} else {
					const evDate = readNonEmptyString(ev.reconciliationDate);
					entityTitle = evDate
						? `Сверка терминала ${providerLabel} за ${evDate}`
						: `Сверка терминала ${providerLabel}`;
				}
				break;
			}
			case "cash_refund_window": {
				const refundCount = readFiniteNumber(ev.refundCount);
				entityTitle =
					refundCount !== null && refundCount > 0
						? `Наличные возвраты за 7 дн. (${Math.trunc(refundCount)} оп.)`
						: "Наличные возвраты за 7 дней";
				break;
			}
			case "organization_ledger": {
				const count = readFiniteNumber(ev.discrepanciesCount);
				entityTitle =
					count !== null && count > 0
						? `Расхождений по счетам: ${Math.trunc(count)}`
						: "Сверка счетов и оплат";
				break;
			}
			default:
				break;
		}

		const patientName = patientId
			? (patientNameMap.get(patientId) ?? null)
			: null;
		const doctorName = doctorUserId
			? (userNameMap.get(doctorUserId) ?? null)
			: null;
		const occurredAt =
			toIsoTimestamp(occurredAtDate) ?? toIsoTimestamp(row.detectedAt);

		return {
			...row,
			patientId,
			patientName,
			doctorName,
			occurredAt,
			entityTitle,
			visitId,
			invoiceId,
			shiftId,
		};
	});
}
