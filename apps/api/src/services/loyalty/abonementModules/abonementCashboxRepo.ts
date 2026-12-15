import { and, asc, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { cashBoxes, cashBoxShifts, cashOperations } from "../../../db/schema.js";
import {
	assertCashBoxAllowedForMethod,
	isNonCashPaymentMethod,
	resolvePreferredCashBoxTypes,
} from "./abonement.pure.js";
import { AbonementDomainError, type CashBoxRow } from "./abonement.types.js";

export async function resolveTargetCashBoxForMethodInTx(
	tx: TenantDb,
	orgId: string,
	method: string,
	explicitCashBoxId?: string | undefined,
): Promise<CashBoxRow | null> {
	if (explicitCashBoxId) {
		const [box] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.id, explicitCashBoxId), eq(cashBoxes.organizationId, orgId)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		if (!box) return null;
		assertCashBoxAllowedForMethod(box, method);
		return box;
	}

	const preferredTypes = resolvePreferredCashBoxTypes(method);
	for (const boxType of preferredTypes) {
		const [box] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, boxType)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		if (box) return box;
	}

	if (isNonCashPaymentMethod(method)) {
		const [cashlessFallback] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.isCashless, true)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		return cashlessFallback ?? null;
	}

	return null;
}

export async function postAbonementCashIncomeInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		clinicId: string;
		patientId: string;
		targetBox: CashBoxRow;
		purchasePriceKopecks: number;
		title: string;
	},
): Promise<void> {
	const { orgId, clinicId, patientId, targetBox, purchasePriceKopecks, title } = params;
	const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
	const purchaseKopBig = BigInt(purchasePriceKopecks);
	const afterKop = beforeKop + purchaseKopBig;

	await tx
		.update(cashBoxes)
		.set({ balanceKopecks: afterKop, updatedAt: new Date() })
		.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

	const [activeShift] = await tx
		.select({ id: cashBoxShifts.id })
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, orgId),
				eq(cashBoxShifts.cashBoxId, targetBox.id),
				eq(cashBoxShifts.status, "open"),
			),
		)
		.orderBy(asc(cashBoxShifts.id))
		.limit(1);

	await tx.insert(cashOperations).values({
		organizationId: orgId,
		clinicId,
		cashBoxId: targetBox.id,
		shiftId: activeShift?.id ?? null,
		operationType: "income",
		amountKopecks: purchaseKopBig,
		balanceBeforeKopecks: beforeKop,
		balanceAfterKopecks: afterKop,
		patientId,
		reasonText: `Продажа абонемента: ${title}`,
	});
}

export async function postAbonementCashRefundExpenseInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		clinicId: string;
		patientId: string;
		targetBox: CashBoxRow;
		refundAmountKopecks: bigint;
		operatorId: string | null;
		reasonText: string;
	},
): Promise<void> {
	const {
		orgId,
		clinicId,
		patientId,
		targetBox,
		refundAmountKopecks,
		operatorId,
		reasonText,
	} = params;
	const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
	if (!targetBox.isCashless && beforeKop < refundAmountKopecks) {
		throw new AbonementDomainError(
			409,
			"InsufficientCashboxFunds",
			"Недостаточно средств в кассе для возврата",
		);
	}
	const afterKop = beforeKop - refundAmountKopecks;

	await tx
		.update(cashBoxes)
		.set({ balanceKopecks: afterKop, updatedAt: new Date() })
		.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

	await tx.insert(cashOperations).values({
		organizationId: orgId,
		clinicId,
		cashBoxId: targetBox.id,
		operationType: "expense",
		amountKopecks: refundAmountKopecks,
		balanceBeforeKopecks: beforeKop,
		balanceAfterKopecks: afterKop,
		operatorId,
		patientId,
		reasonText,
	});
}
