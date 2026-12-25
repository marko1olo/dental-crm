import type {
	ResolveAcquiringReconciliationItemBody,
	V3B6AcquiringProvider,
} from "@dental/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
	cashBoxShifts,
	clinicAnomalyAlerts,
	clinics,
	patients,
	payments,
	users,
} from "../../../db/schema.js";
import { PG_TIMEZONE_SQL_LITERALS } from "../../reports/managerReports/pgTimeZoneLiterals.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	postgresKnowsTimeZone,
} from "../../reports/managerReports/timezone.js";
import {
	formatYmdInTimeZone,
	isAcquiringDiscrepancyOlderThan24h,
	matchAcquiringTransactions,
} from "./acquiringMatcher.pure.js";
import { extractPaymentRefs } from "./acquiringParser.pure.js";
import {
	ACQUIRING_WINDOW_MS,
	type CrmAcquiringCandidate,
	type NormalizedTerminalTransaction,
	type PersistAcquiringReconciliationResult,
	type ResolveAcquiringReconciliationItemResult,
} from "./financialArmorTypes.js";

export async function persistAcquiringReconciliationInTx(
	tx: TenantDb,
	organizationId: string,
	shiftId: string,
	provider: V3B6AcquiringProvider,
	reconciliationDateInput: string | undefined,
	parsedItems: readonly NormalizedTerminalTransaction[],
	terminalTotalKopecks: number,
): Promise<PersistAcquiringReconciliationResult> {
	const [shift] = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, organizationId),
				eq(cashBoxShifts.id, shiftId),
			),
		)
		.limit(1);

	if (!shift) {
		return {
			ok: false,
			statusCode: 404,
			error: "ShiftNotFound",
			message: "Кассовая смена для эквайринговой сверки не найдена.",
		};
	}

	const [firstClinic] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const validTz = await postgresKnowsTimeZone(firstClinic?.timezone, tx);
	const timezone = validTz ?? DEFAULT_CLINIC_TIME_ZONE;
	const tzLiteral =
		PG_TIMEZONE_SQL_LITERALS.get(timezone) ??
		sql.raw(`'${DEFAULT_CLINIC_TIME_ZONE}'`);

	const reconciliationDate =
		reconciliationDateInput ?? formatYmdInTimeZone(shift.openedAt, timezone);

	const methodFilter =
		provider === "sbp"
			? inArray(payments.method, ["online"])
			: inArray(payments.method, ["card", "online"]);

	const crmRows = await tx
		.select({
			id: payments.id,
			amountKopecks: payments.amountKopecks,
			paidAt: payments.paidAt,
			method: payments.method,
			clientMutationId: payments.clientMutationId,
			note: payments.note,
			fiscalReceipt: payments.fiscalReceipt,
		})
		.from(payments)
		.innerJoin(patients, eq(patients.id, payments.patientId))
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(patients.isTrainingSandbox, false),
				eq(payments.status, "paid"),
				methodFilter,
				sql`((${payments.paidAt} AT TIME ZONE ${tzLiteral})::date = ${reconciliationDate}::date OR (${payments.paidAt} >= ${new Date(shift.openedAt.getTime() - ACQUIRING_WINDOW_MS)} AND ${payments.paidAt} <= ${new Date((shift.closedAt ?? new Date()).getTime() + ACQUIRING_WINDOW_MS)}))`,
			),
		)
		.orderBy(asc(payments.paidAt));

	const crmCandidates: CrmAcquiringCandidate[] = crmRows
		.filter((r) => Number(r.amountKopecks) > 0)
		.map((r) => {
			const refs = extractPaymentRefs(r);
			return {
				id: r.id,
				amountKopecks: Number(r.amountKopecks),
				paidAt: r.paidAt,
				method: r.method,
				rrn: refs.rrn,
				sbpOperationId: refs.sbpOperationId,
				externalTransactionId: refs.externalTransactionId,
			};
		});

	const crmCardTotalKopecks = crmCandidates.reduce(
		(acc, p) => acc + p.amountKopecks,
		0,
	);

	const {
		builtItems,
		matchedCount,
		unmatchedTerminalCount,
		unmatchedCrmCount,
		mismatchCount,
		deltaKopecks,
		hasDiscrepancy,
	} = matchAcquiringTransactions(
		parsedItems,
		crmCandidates,
		crmCardTotalKopecks,
		terminalTotalKopecks,
	);

	const [reconciliation] = await tx
		.insert(acquiringShiftReconciliations)
		.values({
			organizationId,
			cashShiftId: shift.id,
			provider,
			reconciliationDate,
			crmCardTotalKopecks: BigInt(crmCardTotalKopecks),
			terminalTotalKopecks: BigInt(terminalTotalKopecks),
			deltaKopecks: BigInt(deltaKopecks),
			matchedCount,
			unmatchedTerminalCount,
			unmatchedCrmCount,
			status: hasDiscrepancy ? "discrepancy_detected" : "matched",
			rawZreportPayload: {
				provider,
				reconciliationDate,
				terminalTotalKopecks,
				itemsCount: parsedItems.length,
			},
		})
		.returning();

	if (!reconciliation) {
		throw new Error("Не удалось сохранить акт эквайринговой сверки");
	}

	const insertedItems =
		builtItems.length > 0
			? await tx
					.insert(acquiringReconciliationItems)
					.values(
						builtItems.map((item) => ({
							organizationId,
							reconciliationId: reconciliation.id,
							matchStatus: item.matchStatus,
							paymentId: item.paymentId,
							externalRrn: item.externalRrn,
							externalTransactionId: item.externalTransactionId,
							sbpOperationId: item.sbpOperationId,
							crmAmountKopecks: item.crmAmountKopecks !== null ? BigInt(item.crmAmountKopecks) : null,
							terminalAmountKopecks: item.terminalAmountKopecks !== null ? BigInt(item.terminalAmountKopecks) : null,
							transactedAt: item.transactedAt,
						})),
					)
					.returning()
			: [];

	let alertCreated = false;
	const isOlderThan24h = isAcquiringDiscrepancyOlderThan24h(
		reconciliationDate,
		parsedItems,
		timezone,
	);

	if (hasDiscrepancy && isOlderThan24h) {
		await tx
			.insert(clinicAnomalyAlerts)
			.values({
				organizationId,
				ruleCode: "acquiring_zreport_mismatch",
				severity: "high",
				entityType: "acquiring_shift_reconciliation",
				entityId: reconciliation.id,
				estimatedExposureKopecks: BigInt(Math.abs(deltaKopecks)),
				evidence: {
					reconciliationId: reconciliation.id,
					shiftId: shift.id,
					provider,
					reconciliationDate,
					crmCardTotalKopecks,
					terminalTotalKopecks,
					deltaKopecks,
					unmatchedTerminalCount,
					unmatchedCrmCount,
					mismatchCount,
				},
				status: "open",
				dedupeKey: `acquiring_zreport_mismatch:${reconciliation.id}`,
			})
			.onConflictDoNothing({
				target: [
					clinicAnomalyAlerts.organizationId,
					clinicAnomalyAlerts.dedupeKey,
				],
			});
		alertCreated = true;
	}

	return {
		ok: true,
		reconciliation,
		items: insertedItems,
		alertCreated,
	};
}

export async function resolveAcquiringReconciliationItemInTx(
	tx: TenantDb,
	organizationId: string,
	reconciliationId: string,
	itemId: string,
	actorUserId: string | null | undefined,
	body: ResolveAcquiringReconciliationItemBody,
): Promise<ResolveAcquiringReconciliationItemResult> {
	// Deterministic lock order: parent reconciliation -> child item prevents double-resolve race & deadlocks.
	const [recon] = await tx
		.select({ id: acquiringShiftReconciliations.id })
		.from(acquiringShiftReconciliations)
		.where(
			and(
				eq(acquiringShiftReconciliations.organizationId, organizationId),
				eq(acquiringShiftReconciliations.id, reconciliationId),
			),
		)
		.orderBy(asc(acquiringShiftReconciliations.id))
		.for("update")
		.limit(1);

	if (!recon) {
		return {
			ok: false,
			statusCode: 404,
			error: "AcquiringReconciliationNotFound",
			message: "Акт эквайринговой сверки не найден.",
		};
	}

	const [item] = await tx
		.select()
		.from(acquiringReconciliationItems)
		.where(
			and(
				eq(acquiringReconciliationItems.organizationId, organizationId),
				eq(acquiringReconciliationItems.reconciliationId, reconciliationId),
				eq(acquiringReconciliationItems.id, itemId),
			),
		)
		.orderBy(asc(acquiringReconciliationItems.id))
		.for("update")
		.limit(1);

	if (!item) {
		return {
			ok: false,
			statusCode: 404,
			error: "AcquiringItemNotFound",
			message: "Позиция эквайринговой сверки не найдена.",
		};
	}

	if (item.resolvedAt !== null) {
		return {
			ok: false,
			statusCode: 409,
			error: "AcquiringItemAlreadyResolved",
			message: "Позиция эквайринговой сверки уже урегулирована.",
		};
	}

	let validActorId: string | null = null;
	if (actorUserId) {
		const [u] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(eq(users.id, actorUserId), eq(users.organizationId, organizationId)),
			)
			.limit(1);
		validActorId = u?.id ?? null;
	}

	const [updatedItem] = await tx
		.update(acquiringReconciliationItems)
		.set({
			resolutionNote: `[${body.resolvedStatus}] ${body.resolutionNote}`,
			resolvedAt: new Date(),
			resolvedByUserId: validActorId,
		})
		.where(
			and(
				eq(acquiringReconciliationItems.organizationId, organizationId),
				eq(acquiringReconciliationItems.id, itemId),
			),
		)
		.returning();

	if (!updatedItem) {
		throw new Error("Не удалось обновить позицию эквайринговой сверки");
	}

	const remainingUnresolved = await tx
		.select({ id: acquiringReconciliationItems.id })
		.from(acquiringReconciliationItems)
		.where(
			and(
				eq(acquiringReconciliationItems.organizationId, organizationId),
				eq(acquiringReconciliationItems.reconciliationId, reconciliationId),
				sql`${acquiringReconciliationItems.matchStatus} <> 'matched'`,
				sql`${acquiringReconciliationItems.resolvedAt} IS NULL`,
			),
		);

	const nextReconStatus =
		remainingUnresolved.length === 0 ? "resolved" : "discrepancy_detected";

	await tx
		.update(acquiringShiftReconciliations)
		.set({
			status: nextReconStatus,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(acquiringShiftReconciliations.organizationId, organizationId),
				eq(acquiringShiftReconciliations.id, reconciliationId),
			),
		);

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "acquiring_reconciliation_item",
			entityId: updatedItem.id,
			action: body.resolvedStatus,
			actorUserId: validActorId ?? undefined,
			reason: `reconciliation=${reconciliationId};nextStatus=${nextReconStatus};note=${body.resolutionNote}`,
		},
		tx,
	);

	return {
		ok: true,
		item: updatedItem,
		reconciliationStatus: nextReconStatus,
	};
}
