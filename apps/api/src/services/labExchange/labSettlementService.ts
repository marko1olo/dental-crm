import {
	kopecksSub,
	sumKopecks,
	type ApproveLabSettlementActBody,
	type GenerateLabSettlementActBody,
	type ReconcileLabSettlementActBody,
} from "@dental/shared";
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
import { LabExchangeDomainError } from "./labExchangeErrors.js";

function computePeriodUtcBounds(periodYm: string): { start: Date; end: Date } {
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
	const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
	const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
	return { start, end };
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

	const { start, end } = computePeriodUtcBounds(body.periodYm);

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

	const unsettledRevisions = await tx
		.select()
		.from(labOrderRevisions)
		.innerJoin(
			labOrders,
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.id, labOrderRevisions.labOrderId),
			),
		)
		.where(
			and(
				eq(labOrderRevisions.organizationId, organizationId),
				eq(labOrders.labPartnerId, body.labPartnerId),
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
		.for("update");

	if (unsettledOrders.length === 0 && unsettledRevisions.length === 0) {
		throw new LabExchangeDomainError(
			409,
			"SettlementPeriodConflict",
			`Нет неучтённых нарядов или ревизий лаборатории "${partner.name}" за период ${body.periodYm}.`,
		);
	}

	const orderBaseAmounts = unsettledOrders.map((o) =>
		Math.max(0, Number(o.labCostKopecks)),
	);
	const positiveRevisionDeltas: number[] = [];
	const creditDeductions: number[] = [];
	let warrantyRevisionsCount = 0;

	for (const o of unsettledOrders) {
		if (o.isWarranty && o.warrantyLiabilityType === "lab_defect" && o.labCostKopecks > 0n) {
			creditDeductions.push(Number(o.labCostKopecks));
		}
	}

	for (const row of unsettledRevisions) {
		const rev = row.lab_order_revisions;
		if (rev.stage === "remake_warranty") {
			warrantyRevisionsCount += 1;
		}
		if (rev.deltaCostKopecks > 0n) {
			positiveRevisionDeltas.push(Number(rev.deltaCostKopecks));
		} else if (rev.deltaCostKopecks < 0n) {
			creditDeductions.push(Math.abs(Number(rev.deltaCostKopecks)));
		}
	}

	const grossCostKopecks = sumKopecks([
		...orderBaseAmounts,
		...positiveRevisionDeltas,
	]);
	const rawDeductionKopecks = sumKopecks(creditDeductions);
	const warrantyDeductionKopecks = Math.min(rawDeductionKopecks, grossCostKopecks);
	const netPayableKopecks = kopecksSub(
		grossCostKopecks,
		warrantyDeductionKopecks,
	);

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

	const partnerShort = partner.id.replace(/-/g, "").slice(0, 6).toUpperCase();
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
			grossCostKopecks: BigInt(grossCostKopecks),
			warrantyDeductionKopecks: BigInt(warrantyDeductionKopecks),
			netPayableKopecks: BigInt(netPayableKopecks),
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
						unsettledRevisions.map((r) => r.lab_order_revisions.id),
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
