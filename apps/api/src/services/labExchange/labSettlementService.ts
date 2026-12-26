import {
	formatShortEntityCode,
	type ApproveLabSettlementActBody,
	GenerateLabSettlementActBody,
	ReconcileLabSettlementActBody,
} from "@dental/shared";
import { getClinicDayBoundsUtc, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	bankStatementTransactions,
	dentalLabPartners,
	labOrderRevisions,
	labOrders,
	labSettlementActs,
	type LabSettlementActRow,
} from "../../db/schema.js";
import { assertAccountingPeriodOpen } from "../finance/accountingPeriodsService.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { LabExchangeDomainError } from "./labExchangeErrors.js";

function computePeriodUtcBoundsInTz(
	periodYm: string,
	timeZone: string,
): { start: Date; end: Date } {
	const [yearStr, monthStr] = periodYm.split("-");
	const year = Number.parseInt(yearStr ?? "", 10);
	const month = Number.parseInt(monthStr ?? "", 10);
	if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
		throw new LabExchangeDomainError(
			400,
			"BadRequest",
			`Некорректный формат периода: ${periodYm}`,
		);
	}
	const safeTz = resolveClinicTimeZone(timeZone);
	const startYmd = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
	const nextYear = month === 12 ? year + 1 : year;
	const nextMonth = month === 12 ? 1 : month + 1;
	const endYmd = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01`;
	return {
		start: getClinicDayBoundsUtc(startYmd, safeTz).startUtc,
		end: getClinicDayBoundsUtc(endYmd, safeTz).startUtc,
	};
}

export async function listLabSettlementActs(
	tx: TenantDb,
	organizationId: string,
	filters?: {
		labPartnerId?: string | undefined;
		periodYm?: string | undefined;
		status?: string | undefined;
	},
): Promise<LabSettlementActRow[]> {
	const conditions = [eq(labSettlementActs.organizationId, organizationId)];
	if (filters?.labPartnerId) {
		conditions.push(eq(labSettlementActs.labPartnerId, filters.labPartnerId));
	}
	if (filters?.periodYm) {
		conditions.push(eq(labSettlementActs.periodYm, filters.periodYm));
	}
	if (filters?.status) {
		conditions.push(eq(labSettlementActs.status, filters.status));
	}

	return tx
		.select()
		.from(labSettlementActs)
		.where(and(...conditions))
		.orderBy(desc(labSettlementActs.createdAt), asc(labSettlementActs.id));
}

export async function generateLabSettlementAct(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: GenerateLabSettlementActBody,
): Promise<LabSettlementActRow> {
	const postingPeriodYm = body.postAdjustmentToOpenPeriodYm ?? body.periodYm;

	// Проверяем открытость учётного периода: закрытый период не переписывается;
	// для запоздалой корректировки нужно явно указать открытый postAdjustmentToOpenPeriodYm.
	await assertAccountingPeriodOpen(tx, organizationId, `${postingPeriodYm}-15`);

	const [partner] = await tx
		.select()
		.from(dentalLabPartners)
		.where(
			and(
				eq(dentalLabPartners.organizationId, organizationId),
				eq(dentalLabPartners.id, body.labPartnerId),
			),
		)
		.orderBy(asc(dentalLabPartners.id))
		.for("update");

	if (!partner) {
		throw new LabExchangeDomainError(
			404,
			"PartnerNotFound",
			"Лаборатория-партнёр не найдена.",
		);
	}

	const tz = (await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	const { start, end } = computePeriodUtcBoundsInTz(body.periodYm, tz);

	const unsettledOrders = await tx
		.select()
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.labPartnerId, body.labPartnerId),
				isNull(labOrders.settledActId),
				ne(labOrders.status, "cancelled"),
				gte(labOrders.createdAt, start),
				lt(labOrders.createdAt, end),
			),
		)
		.orderBy(asc(labOrders.id))
		.for("update");

	const partnerOrderRows = await tx
		.select({ id: labOrders.id })
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.labPartnerId, body.labPartnerId),
			),
		)
		.orderBy(asc(labOrders.id));

	const partnerOrderIds = partnerOrderRows.map((row) => row.id);
	const unsettledOrderIdSet = new Set(unsettledOrders.map((o) => o.id));

	const unsettledRevisions =
		partnerOrderIds.length > 0
			? await tx
					.select()
					.from(labOrderRevisions)
					.where(
						and(
							eq(labOrderRevisions.organizationId, organizationId),
							inArray(labOrderRevisions.labOrderId, partnerOrderIds),
							isNull(labOrderRevisions.settledActId),
							or(
								and(
									gte(labOrderRevisions.createdAt, start),
									lt(labOrderRevisions.createdAt, end),
								),
								unsettledOrders.length > 0
									? inArray(
											labOrderRevisions.labOrderId,
											unsettledOrders.map((o) => o.id),
										)
									: undefined,
							),
						),
					)
					.orderBy(asc(labOrderRevisions.id))
					.for("update")
			: [];

	if (unsettledOrders.length === 0 && unsettledRevisions.length === 0) {
		throw new LabExchangeDomainError(
			409,
			"SettlementPeriodConflict",
			`Нет неучтённых нарядов или ревизий лаборатории "${partner.name}" за период ${body.periodYm}.`,
		);
	}

	// Строго BIGINT копеечный расчёт акта (0 float / Number() потерь) с защитой от двойного вычета и
	// корректным частичным клирингом по многоединичным нарядам.
	let grossCostKopecks = 0n;
	let rawDeductionKopecks = 0n;
	let warrantyRevisionsCount = 0;

	const positiveRevByOrderId = new Map<string, bigint>();
	const negativeRevByOrderId = new Map<string, bigint>();

	for (const rev of unsettledRevisions) {
		if (rev.stage === "remake_warranty") {
			warrantyRevisionsCount += 1;
		}
		if (rev.deltaCostKopecks > 0n) {
			grossCostKopecks += rev.deltaCostKopecks;
			positiveRevByOrderId.set(
				rev.labOrderId,
				(positiveRevByOrderId.get(rev.labOrderId) ?? 0n) + rev.deltaCostKopecks,
			);
		} else if (rev.deltaCostKopecks < 0n) {
			const creditAbs = -rev.deltaCostKopecks;
			negativeRevByOrderId.set(
				rev.labOrderId,
				(negativeRevByOrderId.get(rev.labOrderId) ?? 0n) + creditAbs,
			);
		}
	}

	for (const o of unsettledOrders) {
		const baseOrderCost = o.labCostKopecks > 0n ? o.labCostKopecks : 0n;
		grossCostKopecks += baseOrderCost;

		const explicitNegCredit = negativeRevByOrderId.get(o.id) ?? 0n;
		const orderGrossCeiling = baseOrderCost + (positiveRevByOrderId.get(o.id) ?? 0n);

		const isLabFaultWarranty =
			o.isWarranty &&
			(o.warrantyLiabilityType === "lab_defect" || o.warrantyLiabilityType === "lab_fault");

		if (explicitNegCredit > 0n) {
			// Частичный (или полный) вычет по ревизии: не превышает стоимость этого наряда и не удваивается
			rawDeductionKopecks +=
				explicitNegCredit > orderGrossCeiling ? orderGrossCeiling : explicitNegCredit;
		} else if (isLabFaultWarranty && baseOrderCost > 0n) {
			// Полная гарантийная переделка по вине ЗТЛ — обнуляет начисление за этот наряд
			rawDeductionKopecks += baseOrderCost;
		}
	}

	// Кредитовые ревизии по нарядам, уже закрытым в прошлых актах (не вошедших в unsettledOrders)
	for (const [revOrderId, creditAbs] of negativeRevByOrderId.entries()) {
		if (!unsettledOrderIdSet.has(revOrderId)) {
			rawDeductionKopecks += creditAbs;
		}
	}

	const warrantyDeductionKopecks =
		rawDeductionKopecks > grossCostKopecks ? grossCostKopecks : rawDeductionKopecks;
	const netPayableKopecks = grossCostKopecks - warrantyDeductionKopecks;

	const existingActsCount = (
		await tx
			.select({ id: labSettlementActs.id })
			.from(labSettlementActs)
			.where(
				and(
					eq(labSettlementActs.organizationId, organizationId),
					eq(labSettlementActs.periodYm, body.periodYm),
				),
			)
	).length;

	const partnerShort = formatShortEntityCode(partner.id, 6);
	const actNumber = `ZTL-${body.periodYm}-${partnerShort}-${existingActsCount + 1}`;

	const [act] = await tx
		.insert(labSettlementActs)
		.values({
			organizationId,
			labPartnerId: body.labPartnerId,
			actNumber,
			periodYm: body.periodYm,
			postingPeriodYm,
			status: "draft",
			ordersCount: unsettledOrders.length,
			warrantyRevisionsCount,
			grossCostKopecks,
			warrantyDeductionKopecks,
			netPayableKopecks,
			notes: body.notes ?? null,
			createdByUserId: actorUserId,
		})
		.returning();

	if (!act) {
		throw new LabExchangeDomainError(
			500,
			"BadRequest",
			"Не удалось сформировать акт сверки лаборатории.",
		);
	}

	if (unsettledOrders.length > 0) {
		await tx
			.update(labOrders)
			.set({ settledActId: act.id, updatedAt: new Date() })
			.where(
				and(
					eq(labOrders.organizationId, organizationId),
					inArray(
						labOrders.id,
						unsettledOrders.map((o) => o.id),
					),
				),
			);
	}

	if (unsettledRevisions.length > 0) {
		await tx
			.update(labOrderRevisions)
			.set({ settledActId: act.id })
			.where(
				and(
					eq(labOrderRevisions.organizationId, organizationId),
					inArray(
						labOrderRevisions.id,
						unsettledRevisions.map((r) => r.id),
					),
				),
			);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_settlement_act",
			entityId: act.id,
			action: "generate",
			actorUserId,
			reason: `${act.actNumber}:gross=${grossCostKopecks}:deduct=${warrantyDeductionKopecks}:net=${netPayableKopecks}:post=${postingPeriodYm}`,
		},
		tx,
	);

	return act;
}

export async function approveLabSettlementAct(
	tx: TenantDb,
	organizationId: string,
	actId: string,
	actorUserId: string | null,
	body: ApproveLabSettlementActBody,
): Promise<LabSettlementActRow> {
	const [act] = await tx
		.select()
		.from(labSettlementActs)
		.where(
			and(
				eq(labSettlementActs.organizationId, organizationId),
				eq(labSettlementActs.id, actId),
			),
		)
		.orderBy(asc(labSettlementActs.id))
		.for("update");

	if (!act) {
		throw new LabExchangeDomainError(
			404,
			"SettlementActNotFound",
			"Акт сверки лаборатории не найден.",
		);
	}

	if (act.status === "paid" || act.status === "approved") {
		throw new LabExchangeDomainError(
			409,
			"InvalidSettlementState",
			`Акт сверки ${act.actNumber} уже находится в статусе ${act.status}.`,
		);
	}

	const postingPeriodYm = body.postAdjustmentToOpenPeriodYm ?? act.postingPeriodYm;
	await assertAccountingPeriodOpen(tx, organizationId, `${postingPeriodYm}-15`);

	const now = new Date();
	const [updated] = await tx
		.update(labSettlementActs)
		.set({
			status: "approved",
			postingPeriodYm,
			approvedByUserId: actorUserId,
			approvedAt: now,
			...(body.notes !== undefined ? { notes: body.notes } : {}),
			updatedAt: now,
		})
		.where(
			and(
				eq(labSettlementActs.organizationId, organizationId),
				eq(labSettlementActs.id, actId),
			),
		)
		.returning();

	if (!updated) {
		throw new LabExchangeDomainError(
			404,
			"SettlementActNotFound",
			"Акт сверки лаборатории не найден.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_settlement_act",
			entityId: act.id,
			action: "approve",
			actorUserId,
			reason: `${act.actNumber}:${postingPeriodYm}:net=${act.netPayableKopecks}`,
		},
		tx,
	);

	return updated;
}

export async function reconcileLabSettlementActPayment(
	tx: TenantDb,
	organizationId: string,
	actId: string,
	actorUserId: string | null,
	body: ReconcileLabSettlementActBody,
): Promise<LabSettlementActRow> {
	const [act] = await tx
		.select()
		.from(labSettlementActs)
		.where(
			and(
				eq(labSettlementActs.organizationId, organizationId),
				eq(labSettlementActs.id, actId),
			),
		)
		.orderBy(asc(labSettlementActs.id))
		.for("update");

	if (!act) {
		throw new LabExchangeDomainError(
			404,
			"SettlementActNotFound",
			"Акт сверки лаборатории не найден.",
		);
	}

	if (act.status !== "approved") {
		throw new LabExchangeDomainError(
			409,
			"InvalidSettlementState",
			"Оплату по выписке можно сопоставить только с утверждённым актом (approved).",
		);
	}

	const postingPeriodYm = body.postAdjustmentToOpenPeriodYm ?? act.postingPeriodYm;
	await assertAccountingPeriodOpen(tx, organizationId, `${postingPeriodYm}-15`);

	const [bankTx] = await tx
		.select()
		.from(bankStatementTransactions)
		.where(
			and(
				eq(bankStatementTransactions.organizationId, organizationId),
				eq(bankStatementTransactions.id, body.bankStatementTxId),
			),
		)
		.orderBy(asc(bankStatementTransactions.id))
		.for("update");

	if (!bankTx) {
		throw new LabExchangeDomainError(
			404,
			"BankTransactionNotFound",
			"Строка банковской выписки не найдена.",
		);
	}

	if (bankTx.matchStatus === "matched") {
		throw new LabExchangeDomainError(
			409,
			"BankTransactionAlreadyMatched",
			"Эта строка банковской выписки уже сопоставлена с другим платежом или актом.",
		);
	}

	if (bankTx.direction === "incoming" || bankTx.direction === "credit") {
		throw new LabExchangeDomainError(
			409,
			"InvalidSettlementState",
			"Нельзя зачесть входящий платёж в оплату счёта лаборатории.",
		);
	}

	if (bankTx.amountKopecks !== BigInt(act.netPayableKopecks)) {
		throw new LabExchangeDomainError(
			409,
			"InvalidSettlementState",
			`Сумма платежа в выписке (${bankTx.amountKopecks.toString()} коп.) не совпадает с суммой акта (${act.netPayableKopecks} коп.).`,
		);
	}

	await tx
		.update(bankStatementTransactions)
		.set({ matchStatus: "matched" })
		.where(
			and(
				eq(bankStatementTransactions.organizationId, organizationId),
				eq(bankStatementTransactions.id, bankTx.id),
			),
		);

	const now = new Date();
	const [updatedAct] = await tx
		.update(labSettlementActs)
		.set({
			status: "paid",
			postingPeriodYm,
			bankStatementTxId: bankTx.id,
			paidAt: now,
			...(body.notes !== undefined ? { notes: body.notes } : {}),
			updatedAt: now,
		})
		.where(
			and(
				eq(labSettlementActs.organizationId, organizationId),
				eq(labSettlementActs.id, actId),
			),
		)
		.returning();

	if (!updatedAct) {
		throw new LabExchangeDomainError(
			404,
			"SettlementActNotFound",
			"Акт сверки лаборатории не найден.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "lab_settlement_act",
			entityId: act.id,
			action: "reconcile_payment",
			actorUserId,
			reason: `bankTx=${bankTx.id}:amount=${act.netPayableKopecks}`,
		},
		tx,
	);

	return updatedAct;
}
