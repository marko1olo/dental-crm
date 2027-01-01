import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
	AiUndoEntityType,
	AiUndoItemOutcome,
	AiUndoLedgerItemSummary,
	AiUndoMode,
	AiUndoResponse,
} from "@dental/shared";
import { patientInvoices, invoiceItems } from "../../db/schema/billingModules/billingInvoicesSchema.js";
import { fiscalReceiptQueue, payments } from "../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { toothStateHistory, toothStates } from "../../db/schema/clinical/odontogramSchema.js";
import { treatmentItems } from "../../db/schema/clinical/treatmentPlans/treatmentPlanItemsTable.js";
import { visits } from "../../db/schema/clinical/visitsSchema.js";
import { patientCtPlannings } from "../../db/schema/imaging.js";
import { appointments } from "../../db/schema/schedule/appointmentsTable.js";
import {
	aiActionUndoLedger,
	type AiUndoOperationKind,
	type AiUndoStatus,
} from "../../db/schema/v2v5ClinicalAiBrain.js";
import type { TenantDb } from "../../db/rls.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { SyncQueueManager } from "../../services/sync/syncGateway/syncQueueManager.js";

export type UndoConflictCode =
	| "UndoStateDiverged"
	| "VisitSignedLocked"
	| "InvoicePaymentLocked"
	| "AppointmentHasVisitsLocked";

export class UndoConflictError extends Error {
	readonly statusCode = 409;
	readonly code: UndoConflictCode;
	readonly details?: unknown;

	constructor(
		code: UndoConflictCode,
		message: string,
		details?: unknown,
	) {
		super(message);
		this.name = "UndoConflictError";
		this.code = code;
		this.details = details;
	}
}

export class UndoNotFoundError extends Error {
	readonly statusCode = 404;
	readonly code = "UndoBatchNotFound";

	constructor(message: string) {
		super(message);
		this.name = "UndoBatchNotFoundError";
	}
}

function stableSortValue(value: unknown): unknown {
	if (value === null || value === undefined) {
		return null;
	}
	if (typeof value === "bigint") {
		return value.toString();
	}
	if (value instanceof Date) {
		return value.toISOString();
	}
	if (Array.isArray(value)) {
		return value.map(stableSortValue);
	}
	if (isPlainRecord(value)) {
		const entries = Object.entries(value).sort(([a], [b]) =>
			a.localeCompare(b),
		);
		const normalized: Record<string, unknown> = {};
		for (const [k, v] of entries) {
			if (v !== undefined) {
				normalized[k] = stableSortValue(v);
			}
		}
		return normalized;
	}
	return value;
}

export function computeUndoSnapshotHash(snapshot: Record<string, unknown> | null): string {
	const canonical = JSON.stringify(stableSortValue(snapshot ?? {}));
	return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function projectToothStateSnapshot(
	row: typeof toothStates.$inferSelect,
): Record<string, unknown> {
	return {
		id: row.id,
		patientId: row.patientId,
		toothNumber: row.toothNumber,
		state: row.state,
		surfaces: row.surfaces ?? null,
		notes: row.notes ?? null,
		clinicalData: row.clinicalData ?? null,
		canalMeasurements: row.canalMeasurements ?? null,
	};
}

export function projectVisitSnapshot(
	row: typeof visits.$inferSelect,
): Record<string, unknown> {
	return {
		id: row.id,
		status: row.status,
		complaint: row.complaint ?? null,
		anamnesis: row.anamnesis ?? null,
		objectiveStatus: row.objectiveStatus ?? null,
		diagnosis: row.diagnosis ?? null,
		treatmentPlan: row.treatmentPlan ?? null,
		doctorSummary: row.doctorSummary ?? null,
		draftAutosave: row.draftAutosave ?? null,
	};
}

export function projectTreatmentItemSnapshot(
	row: typeof treatmentItems.$inferSelect,
): Record<string, unknown> {
	return {
		id: row.id,
		patientId: row.patientId,
		visitId: row.visitId ?? null,
		serviceId: row.serviceId ?? null,
		toothCode: row.toothCode ?? null,
		title: row.title,
		quantity: row.quantity,
		priceKopecks: row.priceKopecks.toString(),
		unitPriceKopecks: row.unitPriceKopecks.toString(),
		discountKopecks: row.discountKopecks.toString(),
		status: row.status,
		notes: row.notes ?? null,
	};
}

export function projectPatientInvoiceSnapshot(
	row: typeof patientInvoices.$inferSelect,
): Record<string, unknown> {
	return {
		id: row.id,
		patientId: row.patientId,
		visitId: row.visitId ?? null,
		totalPriceKopecks: row.totalPriceKopecks.toString(),
		status: row.status,
		paidAt: row.paidAt ? row.paidAt.toISOString() : null,
	};
}

export function projectAppointmentSnapshot(
	row: typeof appointments.$inferSelect,
): Record<string, unknown> {
	return {
		id: row.id,
		patientId: row.patientId ?? null,
		doctorUserId: row.doctorUserId ?? null,
		assistantUserId: row.assistantUserId ?? null,
		chairId: row.chairId ?? null,
		status: row.status,
		startsAt: row.startsAt.toISOString(),
		endsAt: row.endsAt.toISOString(),
		reason: row.reason ?? null,
		comment: row.comment ?? null,
	};
}

export function projectCtPlanningSnapshot(
	row: typeof patientCtPlannings.$inferSelect,
): Record<string, unknown> {
	return {
		id: row.id,
		patientId: row.patientId,
		studyInstanceUid: row.studyInstanceUid,
		implantPositions: row.implantPositions ?? null,
		implantsJson: row.implantsJson,
		planStatus: row.planStatus,
		notes: row.notes ?? null,
	};
}

export async function recordAiActionUndoEntry(
	tx: TenantDb,
	input: {
		organizationId: string;
		undoBatchId: string;
		copilotSessionId?: string | null | undefined;
		visitId?: string | null | undefined;
		patientId?: string | null | undefined;
		doctorId: string;
		toolName: string;
		actionSummaryRu: string;
		entityType: AiUndoEntityType;
		entityId: string;
		operationKind: AiUndoOperationKind;
		beforeSnapshot: Record<string, unknown> | null;
		afterSnapshot: Record<string, unknown>;
	},
): Promise<string> {
	const expectedAfterHash = computeUndoSnapshotHash(input.afterSnapshot);
	const [inserted] = await tx
		.insert(aiActionUndoLedger)
		.values({
			organizationId: input.organizationId,
			undoBatchId: input.undoBatchId,
			copilotSessionId: input.copilotSessionId ?? null,
			visitId: input.visitId ?? null,
			patientId: input.patientId ?? null,
			doctorId: input.doctorId,
			toolName: input.toolName,
			actionSummaryRu: input.actionSummaryRu,
			entityType: input.entityType,
			entityId: input.entityId,
			operationKind: input.operationKind,
			beforeSnapshotJson: input.beforeSnapshot,
			afterSnapshotJson: input.afterSnapshot,
			expectedAfterHash,
			status: "applied",
		})
		.returning({ id: aiActionUndoLedger.id });

	if (!inserted) {
		throw new Error("FAILED_TO_RECORD_AI_UNDO_LEDGER");
	}
	return inserted.id;
}

export async function listUndoItemsForBatch(
	tx: TenantDb,
	organizationId: string,
	undoBatchId: string,
): Promise<AiUndoLedgerItemSummary[]> {
	const rows = await tx
		.select()
		.from(aiActionUndoLedger)
		.where(
			and(
				eq(aiActionUndoLedger.organizationId, organizationId),
				eq(aiActionUndoLedger.undoBatchId, undoBatchId),
			),
		)
		.orderBy(desc(aiActionUndoLedger.createdAt))
		.limit(200);

	return rows.map((row) => ({
		id: row.id,
		undoBatchId: row.undoBatchId,
		toolName: row.toolName,
		actionSummaryRu: row.actionSummaryRu,
		entityType: row.entityType,
		entityId: row.entityId,
		operationKind: row.operationKind,
		status: row.status,
		createdAt: row.createdAt.toISOString(),
		revertedAt: row.revertedAt ? row.revertedAt.toISOString() : null,
	}));
}

async function isVisitSignedLocked(
	tx: TenantDb,
	organizationId: string,
	visitId: string | null | undefined,
): Promise<boolean> {
	if (!visitId) return false;
	const rows = await tx
		.select({ status: visits.status, signedAt: visits.signedAt })
		.from(visits)
		.where(and(eq(visits.organizationId, organizationId), eq(visits.id, visitId)))
		.limit(1);
	const row = rows[0];
	return Boolean(row && (row.status === "signed" || row.signedAt !== null));
}

function asNullableString(val: unknown): string | null {
	return typeof val === "string" ? val : null;
}

function asNumberOrDefault(val: unknown, fallback: number): number {
	return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function parseKopecksBigIntOrThrow(val: unknown, fieldName: string, entityId: string): bigint {
	if (typeof val === "bigint") return val;
	if (typeof val === "number" && Number.isFinite(val) && Number.isInteger(val)) {
		return BigInt(val);
	}
	if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
		return BigInt(val.trim());
	}
	throw new UndoConflictError(
		"UndoStateDiverged",
		`Не удалось безопасно восстановить сумму (${fieldName}) для записи ${entityId}. Проверьте позицию вручную.`,
		{ fieldName, entityId, receivedType: typeof val },
	);
}

const UNLOCKED_DRAFT_INVOICE_STATUSES = new Set(["draft", "pending"]);

type InvoiceLockReason =
	| "issued"
	| "paid"
	| "fiscalized"
	| "refunded"
	| "voided"
	| "payment_exists"
	| null;

async function getInvoiceLockReasonForUndo(
	tx: TenantDb,
	organizationId: string,
	invoiceId: string,
	knownInvoice?: { readonly status: string; readonly paidAt: Date | null },
): Promise<InvoiceLockReason> {
	let inv = knownInvoice;
	if (!inv) {
		const invRows = await tx
			.select({ status: patientInvoices.status, paidAt: patientInvoices.paidAt })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, organizationId),
					eq(patientInvoices.id, invoiceId),
				),
			)
			.limit(1);
		inv = invRows[0];
	}
	if (inv && (!UNLOCKED_DRAFT_INVOICE_STATUSES.has(inv.status) || inv.paidAt !== null)) {
		const normalized = inv.status.toLowerCase();
		if (normalized === "refunded" || normalized === "partially_refunded") return "refunded";
		if (normalized === "void" || normalized === "voided" || normalized === "cancelled" || normalized === "canceled") return "voided";
		if (normalized === "issued" || normalized === "unpaid" || normalized === "sent") return "issued";
		return "paid";
	}
	const p1 = alias(payments, "p1");
	const fiscalizedPaymentRows = await tx
		.select({ id: p1.id })
		.from(p1)
		.where(
			and(
				eq(p1.organizationId, organizationId),
				eq(p1.invoiceId, invoiceId),
				or(
					isNotNull(p1.fiscalReceiptNumber),
					isNotNull(p1.fiscalReceiptIssuedAt),
					sql`EXISTS (
						SELECT 1 FROM ${fiscalReceiptQueue} AS frq
						WHERE frq.organization_id = ${organizationId}::uuid
							AND frq.payment_id = "p1"."id"
							AND frq.status IN ('pending_print', 'printing', 'printed', 'offline_pending')
					)`,
				),
			),
		)
		.limit(1);
	if (fiscalizedPaymentRows.length > 0) {
		return "fiscalized";
	}
	const anyPaymentRows = await tx
		.select({ id: payments.id })
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.invoiceId, invoiceId),
			),
		)
		.limit(1);
	return anyPaymentRows.length > 0 ? "payment_exists" : null;
}

async function applySingleLedgerItemUndo(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
	item: typeof aiActionUndoLedger.$inferSelect,
	mode: AiUndoMode,
	executionScope: "batch" | "single" = "batch",
): Promise<AiUndoItemOutcome> {
	if (item.status === "reverted") {
		return {
			ledgerItemId: item.id,
			entityType: item.entityType,
			entityId: item.entityId,
			status: "reverted",
			messageRu: "Изменение уже было отменено ранее.",
		};
	}

	if (await isVisitSignedLocked(tx, organizationId, item.visitId)) {
		if (mode === "batch_strict") {
			throw new UndoConflictError(
				"VisitSignedLocked",
				"Визит уже подписан — откат изменения невозможен.",
				{ ledgerItemId: item.id, entityId: item.entityId },
			);
		}
		await tx
			.update(aiActionUndoLedger)
			.set({ status: "locked_by_sign" })
			.where(
				and(
					eq(aiActionUndoLedger.id, item.id),
					eq(aiActionUndoLedger.organizationId, organizationId),
				),
			);
		return {
			ledgerItemId: item.id,
			entityType: item.entityType,
			entityId: item.entityId,
			status: "locked_by_sign",
			messageRu: "Визит подписан и заблокирован от автоматического отката.",
		};
	}

	let currentSnapshot: Record<string, unknown> | null = null;
	let paymentLockReason: InvoiceLockReason = null;

	switch (item.entityType) {
		case "tooth_states": {
			const rows = await tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, organizationId),
						eq(toothStates.id, item.entityId),
					),
				)
				.orderBy(asc(toothStates.id))
				.limit(1)
				.for("update");
			const row = rows[0];
			if (row) {
				currentSnapshot = projectToothStateSnapshot(row);
			}
			break;
		}
		case "visits": {
			const rows = await tx
				.select()
				.from(visits)
				.where(and(eq(visits.organizationId, organizationId), eq(visits.id, item.entityId)))
				.orderBy(asc(visits.id))
				.limit(1)
				.for("update");
			const row = rows[0];
			if (row) {
				if (row.status === "signed" || row.signedAt !== null) {
					if (mode === "batch_strict") {
						throw new UndoConflictError(
							"VisitSignedLocked",
							"Дневник визита подписан и заблокирован.",
							{ ledgerItemId: item.id },
						);
					}
					await tx
						.update(aiActionUndoLedger)
						.set({ status: "locked_by_sign" })
						.where(
							and(
								eq(aiActionUndoLedger.id, item.id),
								eq(aiActionUndoLedger.organizationId, organizationId),
							),
						);
					return {
						ledgerItemId: item.id,
						entityType: item.entityType,
						entityId: item.entityId,
						status: "locked_by_sign",
						messageRu: "Визит подписан — откат дневника заблокирован.",
					};
				}
				currentSnapshot = projectVisitSnapshot(row);
			}
			break;
		}
		case "treatment_items": {
			const rows = await tx
				.select()
				.from(treatmentItems)
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.id, item.entityId),
					),
				)
				.orderBy(asc(treatmentItems.id))
				.limit(1)
				.for("update");
			const row = rows[0];
			if (row) {
				if (row.invoiceId) {
					paymentLockReason = await getInvoiceLockReasonForUndo(tx, organizationId, row.invoiceId);
				}
				currentSnapshot = projectTreatmentItemSnapshot(row);
			}
			break;
		}
		case "patient_invoices": {
			const rows = await tx
				.select()
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, organizationId),
						eq(patientInvoices.id, item.entityId),
					),
				)
				.orderBy(asc(patientInvoices.id))
				.limit(1)
				.for("update");
			const row = rows[0];
			if (row) {
				paymentLockReason = await getInvoiceLockReasonForUndo(tx, organizationId, row.id, {
					status: row.status,
					paidAt: row.paidAt,
				});
				currentSnapshot = projectPatientInvoiceSnapshot(row);
			}
			break;
		}
		case "appointments": {
			const rows = await tx
				.select()
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(appointments.id, item.entityId),
					),
				)
				.orderBy(asc(appointments.id))
				.limit(1)
				.for("update");
			const row = rows[0];
			if (row) {
				if (item.operationKind === "insert" || !item.beforeSnapshotJson) {
					const linkedVisits = await tx
						.select({ id: visits.id })
						.from(visits)
						.where(
							and(
								eq(visits.organizationId, organizationId),
								eq(visits.appointmentId, item.entityId),
							),
						)
						.limit(1);
					if (linkedVisits.length > 0) {
						if (mode === "batch_strict") {
							throw new UndoConflictError(
								"AppointmentHasVisitsLocked",
								"К записи привязан визит — удаление записи отменено.",
								{ ledgerItemId: item.id, entityId: item.entityId, visitId: linkedVisits[0]?.id },
							);
						}
						await tx
							.update(aiActionUndoLedger)
							.set({ status: "locked_by_sign" })
							.where(
								and(
									eq(aiActionUndoLedger.id, item.id),
									eq(aiActionUndoLedger.organizationId, organizationId),
								),
							);
						return {
							ledgerItemId: item.id,
							entityType: item.entityType,
							entityId: item.entityId,
							status: "locked_by_sign",
							messageRu: "К записи уже привязан визит — удаление записи остановлено.",
						};
					}
				}
				currentSnapshot = projectAppointmentSnapshot(row);
			}
			break;
		}
		case "patient_ct_plannings":
		case "cbct_implant_plans": {
			const rows = await tx
				.select()
				.from(patientCtPlannings)
				.where(
					and(
						eq(patientCtPlannings.organizationId, organizationId),
						eq(patientCtPlannings.id, item.entityId),
					),
				)
				.orderBy(asc(patientCtPlannings.id))
				.limit(1)
				.for("update");
			const row = rows[0];
			if (row) {
				currentSnapshot = projectCtPlanningSnapshot(row);
			}
			break;
		}
	}

	if (paymentLockReason !== null) {
		const strictMsg =
			paymentLockReason === "fiscalized"
				? "По счёту сформирован кассовый чек — откат позиции невозможен, оформите возврат через кассу."
				: paymentLockReason === "refunded"
					? "По счёту оформлен возврат — откат позиции невозможен."
					: paymentLockReason === "voided"
						? "Счёт аннулирован — откат позиции невозможен."
						: paymentLockReason === "issued"
							? "Счёт уже выставлен пациенту — откат позиции невозможен."
							: paymentLockReason === "payment_exists"
								? "По счёту проведены платежи — откат позиции невозможен."
								: "Счёт уже оплачен — откат позиции невозможен.";
		const safeMsg =
			paymentLockReason === "fiscalized"
				? "По счёту есть кассовый чек — позиция защищена от отката."
				: paymentLockReason === "refunded"
					? "По счёту оформлен возврат — позиция защищена от отката."
					: paymentLockReason === "voided"
						? "Счёт аннулирован — позиция защищена от отката."
						: paymentLockReason === "issued"
							? "Счёт уже выставлен пациенту — позиция защищена от отката."
							: paymentLockReason === "payment_exists"
								? "По счёту есть оплата или возврат — позиция защищена от отката."
								: "Позиция связана с оплаченным счётом и не может быть откатана.";
		if (mode === "batch_strict") {
			throw new UndoConflictError(
				"InvoicePaymentLocked",
				strictMsg,
				{ ledgerItemId: item.id, entityId: item.entityId, lockReason: paymentLockReason },
			);
		}
		await tx
			.update(aiActionUndoLedger)
			.set({ status: "locked_by_payment" })
			.where(
				and(
					eq(aiActionUndoLedger.id, item.id),
					eq(aiActionUndoLedger.organizationId, organizationId),
				),
			);
		return {
			ledgerItemId: item.id,
			entityType: item.entityType,
			entityId: item.entityId,
			status: "locked_by_payment",
			messageRu: safeMsg,
		};
	}

	const currentHash = computeUndoSnapshotHash(currentSnapshot);
	const stateMatches = currentSnapshot !== null && currentHash === item.expectedAfterHash;

	if (!stateMatches) {
		if (mode === "batch_strict") {
			throw new UndoConflictError(
				"UndoStateDiverged",
				"Запись была изменена вручную после действия ассистента — откат остановлен.",
				{
					ledgerItemId: item.id,
					entityType: item.entityType,
					entityId: item.entityId,
					expectedAfterHash: item.expectedAfterHash,
					actualHash: currentHash,
				},
			);
		}
		await tx
			.update(aiActionUndoLedger)
			.set({ status: "skipped_manual_override" })
			.where(
				and(
					eq(aiActionUndoLedger.id, item.id),
					eq(aiActionUndoLedger.organizationId, organizationId),
				),
			);
		return {
			ledgerItemId: item.id,
			entityType: item.entityType,
			entityId: item.entityId,
			status: "skipped_manual_override",
			messageRu: "Пропущено: врач отредактировал запись вручную после действия ассистента.",
		};
	}

	const before = item.beforeSnapshotJson;

	switch (item.entityType) {
		case "tooth_states": {
			if (item.operationKind === "insert" || !before) {
				const patientId = asNullableString(item.afterSnapshotJson.patientId);
				const toothNumber = asNumberOrDefault(item.afterSnapshotJson.toothNumber, 0);
				if (patientId && toothNumber > 0) {
					await tx.insert(toothStateHistory).values({
						organizationId,
						patientId,
						toothNumber,
						previousState: asNullableString(item.afterSnapshotJson.state),
						newState: "healthy",
						previousSurfaces: item.afterSnapshotJson.surfaces ?? null,
						newSurfaces: null,
						reason: "Откат действия ассистента",
						changedByUserId: doctorId,
					});
				}
				await tx
					.delete(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, organizationId),
							eq(toothStates.id, item.entityId),
						),
					);
			} else {
				const prevState = asNullableString(before.state) ?? "healthy";
				const prevNotes = asNullableString(before.notes);
				const patientId = asNullableString(before.patientId);
				const toothNumber = asNumberOrDefault(before.toothNumber, 0);
				await tx
					.update(toothStates)
					.set({
						state: prevState,
						surfaces: before.surfaces ?? null,
						notes: prevNotes,
						clinicalData: before.clinicalData ?? null,
						canalMeasurements: before.canalMeasurements ?? null,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(toothStates.organizationId, organizationId),
							eq(toothStates.id, item.entityId),
						),
					);
				if (patientId && toothNumber > 0) {
					await tx.insert(toothStateHistory).values({
						organizationId,
						patientId,
						toothNumber,
						previousState: asNullableString(item.afterSnapshotJson.state),
						newState: prevState,
						previousSurfaces: item.afterSnapshotJson.surfaces ?? null,
						newSurfaces: before.surfaces ?? null,
						reason: "Откат действия ассистента",
						changedByUserId: doctorId,
					});
				}
			}
			break;
		}
		case "visits": {
			if (before) {
				await tx
					.update(visits)
					.set({
						complaint: asNullableString(before.complaint),
						anamnesis: asNullableString(before.anamnesis),
						objectiveStatus: asNullableString(before.objectiveStatus),
						diagnosis: asNullableString(before.diagnosis),
						treatmentPlan: asNullableString(before.treatmentPlan),
						doctorSummary: asNullableString(before.doctorSummary),
						draftAutosave: before.draftAutosave ?? null,
						updatedAt: new Date(),
					})
					.where(
						and(eq(visits.organizationId, organizationId), eq(visits.id, item.entityId)),
					);
			}
			break;
		}
		case "treatment_items": {
			if (item.operationKind === "insert" || !before) {
				await tx
					.delete(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, organizationId),
							eq(treatmentItems.id, item.entityId),
						),
					);
			} else {
				const prevTitle = asNullableString(before.title);
				if (!prevTitle || !prevTitle.trim()) {
					throw new UndoConflictError(
						"UndoStateDiverged",
						"В снимке отката отсутствует название услуги — проверьте позицию вручную.",
						{ ledgerItemId: item.id, entityId: item.entityId },
					);
				}
				await tx
					.update(treatmentItems)
					.set({
						toothCode: asNullableString(before.toothCode),
						title: prevTitle.trim(),
						priceKopecks: parseKopecksBigIntOrThrow(before.priceKopecks, "priceKopecks", item.entityId),
						unitPriceKopecks: parseKopecksBigIntOrThrow(before.unitPriceKopecks, "unitPriceKopecks", item.entityId),
						discountKopecks: parseKopecksBigIntOrThrow(before.discountKopecks, "discountKopecks", item.entityId),
						notes: asNullableString(before.notes),
					})
					.where(
						and(
							eq(treatmentItems.organizationId, organizationId),
							eq(treatmentItems.id, item.entityId),
						),
					);
			}
			break;
		}
		case "patient_invoices": {
			if (item.operationKind === "insert" || !before) {
				const linkedItems = await tx
					.select()
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, organizationId),
							eq(treatmentItems.invoiceId, item.entityId),
						),
					);
				// Always unlink pre-existing treatmentItems instead of deleting them.
				if (linkedItems.length > 0) {
					await tx
						.update(treatmentItems)
						.set({ invoiceId: null })
						.where(
							and(
								eq(treatmentItems.organizationId, organizationId),
								eq(treatmentItems.invoiceId, item.entityId),
							),
						);
				}
				// In single-item undo, delete only treatmentItems created in this exact undoBatchId
				// whose snapshot still matches expectedAfterHash. In batch undo, rank 20 handles them.
				if (executionScope === "single" && linkedItems.length > 0) {
					const linkedIds = linkedItems.map((row) => row.id);
					const sameBatchLedgerRows = await tx
						.select()
						.from(aiActionUndoLedger)
						.where(
							and(
								eq(aiActionUndoLedger.organizationId, organizationId),
								eq(aiActionUndoLedger.undoBatchId, item.undoBatchId),
								eq(aiActionUndoLedger.entityType, "treatment_items"),
								eq(aiActionUndoLedger.operationKind, "insert"),
								eq(aiActionUndoLedger.status, "applied"),
								inArray(aiActionUndoLedger.entityId, linkedIds),
							),
						);
					const linkedById = new Map(linkedItems.map((row) => [row.id, row]));
					const nowReverted = new Date();
					for (const batchItemRow of sameBatchLedgerRows) {
						const treatmentRow = linkedById.get(batchItemRow.entityId);
						if (!treatmentRow) continue;
						const rowHash = computeUndoSnapshotHash(projectTreatmentItemSnapshot(treatmentRow));
						if (rowHash !== batchItemRow.expectedAfterHash) continue;
						await tx
							.delete(treatmentItems)
							.where(
								and(
									eq(treatmentItems.organizationId, organizationId),
									eq(treatmentItems.id, batchItemRow.entityId),
								),
							);
						await tx
							.update(aiActionUndoLedger)
							.set({ status: "reverted", revertedAt: nowReverted, revertedBy: doctorId })
							.where(
								and(
									eq(aiActionUndoLedger.id, batchItemRow.id),
									eq(aiActionUndoLedger.organizationId, organizationId),
								),
							);
					}
				}
				await tx
					.delete(invoiceItems)
					.where(
						and(
							eq(invoiceItems.organizationId, organizationId),
							eq(invoiceItems.invoiceId, item.entityId),
						),
					);
				await tx
					.delete(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, organizationId),
							eq(patientInvoices.id, item.entityId),
						),
					);
			} else {
				throw new UndoConflictError(
					"UndoStateDiverged",
					"Автоматический откат изменения существующего счёта не поддерживается — проверьте счёт вручную.",
					{ entityType: item.entityType, entityId: item.entityId, operationKind: item.operationKind },
				);
			}
			break;
		}
		case "appointments": {
			if (item.operationKind === "insert" || !before) {
				const changeLogRow = await SyncQueueManager.recordSyncChangeLog({
					tx,
					organizationId,
					entityKind: "appointment",
					entityId: item.entityId,
					op: "delete",
				});
				await SyncQueueManager.recordEntityTombstone({
					tx,
					organizationId,
					entityKind: "appointment",
					entityId: item.entityId,
					seqId: changeLogRow.seqId > 0 ? BigInt(changeLogRow.seqId) : null,
					deletedByUserId: doctorId,
					reason: "Откат действия ассистента",
				});
				await tx
					.delete(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.id, item.entityId),
						),
					);
			} else {
				const prevStartsAt =
					typeof before.startsAt === "string" && !Number.isNaN(Date.parse(before.startsAt))
						? new Date(before.startsAt)
						: undefined;
				const prevEndsAt =
					typeof before.endsAt === "string" && !Number.isNaN(Date.parse(before.endsAt))
						? new Date(before.endsAt)
						: undefined;
				const rawStatus = asNullableString(before.status);
				const prevStatus =
					rawStatus === "planned" ||
					rawStatus === "confirmed" ||
					rawStatus === "arrived" ||
					rawStatus === "in_treatment" ||
					rawStatus === "completed" ||
					rawStatus === "cancelled" ||
					rawStatus === "no_show"
						? rawStatus
						: undefined;
				await tx
					.update(appointments)
					.set({
						...(prevStatus ? { status: prevStatus } : {}),
						...(prevStartsAt ? { startsAt: prevStartsAt } : {}),
						...(prevEndsAt ? { endsAt: prevEndsAt } : {}),
						...(Object.prototype.hasOwnProperty.call(before, "assistantUserId")
							? { assistantUserId: asNullableString(before.assistantUserId) }
							: {}),
						...(Object.prototype.hasOwnProperty.call(before, "chairId")
							? { chairId: asNullableString(before.chairId) }
							: {}),
						reason: asNullableString(before.reason),
						comment: asNullableString(before.comment),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.id, item.entityId),
						),
					);
			}
			break;
		}
		case "patient_ct_plannings":
		case "cbct_implant_plans": {
			if (item.operationKind === "insert" || !before) {
				await tx
					.delete(patientCtPlannings)
					.where(
						and(
							eq(patientCtPlannings.organizationId, organizationId),
							eq(patientCtPlannings.id, item.entityId),
						),
					);
			} else {
				await tx
					.update(patientCtPlannings)
					.set({
						implantPositions: before.implantPositions ?? null,
						implantsJson: asNullableString(before.implantsJson) ?? "[]",
						planStatus: asNullableString(before.planStatus) ?? "draft",
						notes: asNullableString(before.notes),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientCtPlannings.organizationId, organizationId),
							eq(patientCtPlannings.id, item.entityId),
						),
					);
			}
			break;
		}
	}

	const revertedAt = new Date();
	await tx
		.update(aiActionUndoLedger)
		.set({
			status: "reverted",
			revertedAt,
			revertedBy: doctorId,
		})
		.where(
			and(
				eq(aiActionUndoLedger.id, item.id),
				eq(aiActionUndoLedger.organizationId, organizationId),
			),
		);

	return {
		ledgerItemId: item.id,
		entityType: item.entityType,
		entityId: item.entityId,
		status: "reverted",
		messageRu: item.actionSummaryRu
			? `Отменили: ${item.actionSummaryRu}.`
			: "Изменение отменено.",
	};
}

const UNDO_ENTITY_REVERSE_ORDER: Readonly<Record<AiUndoEntityType, number>> = {
	patient_invoices: 10,
	treatment_items: 20,
	visits: 30,
	tooth_states: 40,
	patient_ct_plannings: 50,
	cbct_implant_plans: 50,
	appointments: 60,
};

export async function executeBatchUndo(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
	undoBatchId: string,
	mode: AiUndoMode = "batch_safe",
): Promise<AiUndoResponse> {
	const rawRows = await tx
		.select()
		.from(aiActionUndoLedger)
		.where(
			and(
				eq(aiActionUndoLedger.organizationId, organizationId),
				eq(aiActionUndoLedger.undoBatchId, undoBatchId),
				inArray(aiActionUndoLedger.status, ["applied", "reverted"]),
			),
		)
		.orderBy(asc(aiActionUndoLedger.entityId), asc(aiActionUndoLedger.id))
		.limit(200)
		.for("update");

	if (rawRows.length === 0) {
		throw new UndoNotFoundError("Пакет отмены не найден в журнале действий ассистента.");
	}

	// Revert child/financial entities strictly BEFORE parent visits/odontogram rows (FK-safe order).
	const rows = [...rawRows].sort((a, b) => {
		const rankDiff = (UNDO_ENTITY_REVERSE_ORDER[a.entityType] ?? 99) - (UNDO_ENTITY_REVERSE_ORDER[b.entityType] ?? 99);
		if (rankDiff !== 0) return rankDiff;
		const entityCmp = a.entityId.localeCompare(b.entityId);
		return entityCmp !== 0 ? entityCmp : a.id.localeCompare(b.id);
	});

	const outcomes: AiUndoItemOutcome[] = [];
	let revertedCount = 0;
	let skippedCount = 0;

	for (const row of rows) {
		const outcome = await applySingleLedgerItemUndo(
			tx,
			organizationId,
			doctorId,
			row,
			mode,
		);
		outcomes.push(outcome);
		if (outcome.status === "reverted") {
			revertedCount += 1;
		} else {
			skippedCount += 1;
		}
	}

	return {
		undoBatchId,
		mode,
		revertedCount,
		skippedCount,
		items: outcomes,
	};
}

export async function executeSingleItemUndo(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
	undoBatchId: string,
	ledgerItemId: string,
	mode: AiUndoMode = "batch_strict",
): Promise<AiUndoResponse> {
	const rows = await tx
		.select()
		.from(aiActionUndoLedger)
		.where(
			and(
				eq(aiActionUndoLedger.organizationId, organizationId),
				eq(aiActionUndoLedger.undoBatchId, undoBatchId),
				eq(aiActionUndoLedger.id, ledgerItemId),
			),
		)
		.orderBy(asc(aiActionUndoLedger.id))
		.limit(1)
		.for("update");

	const row = rows[0];
	if (!row) {
		throw new UndoNotFoundError("Запись журнала отмены не найдена.");
	}

	const outcome = await applySingleLedgerItemUndo(
		tx,
		organizationId,
		doctorId,
		row,
		mode,
		"single",
	);

	const status: AiUndoStatus = outcome.status;
	return {
		undoBatchId,
		mode,
		revertedCount: status === "reverted" ? 1 : 0,
		skippedCount: status === "reverted" ? 0 : 1,
		items: [outcome],
	};
}
