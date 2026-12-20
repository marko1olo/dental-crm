import {
	computeTreatmentItemTotalKopecks,
	type VkkFinancialComparison,
} from "./vkkTypes.js";

export interface FinancialAuditInput {
	readonly normalizedTeeth: readonly string[];
	readonly matchesTargetTooth: (toothCode: string | null | undefined) => boolean;
	readonly claimedAmountKopecks: number | undefined;
	readonly paymentRows: readonly {
		amountKopecks: bigint;
		status: string;
		method: string;
		installmentContractId: string | null;
		invoiceId: string | null;
		visitId: string | null;
	}[];
	readonly dmsItemRows: readonly {
		insurerAcceptedKopecks: bigint;
		insurerClaimedKopecks: bigint;
	}[];
	readonly invoiceRows: readonly {
		id: string;
		status: string;
		totalPriceKopecks: bigint;
	}[];
	readonly invoiceItemRows: readonly {
		invoiceId: string;
		toothCode: string | null;
		totalPriceKopecks: bigint;
	}[];
	readonly treatmentItemRows: readonly {
		invoiceId: string | null;
		visitId: string | null;
		toothCode: string | null;
		priceKopecks: bigint;
		unitPriceKopecks: bigint;
		discountKopecks: bigint;
		quantity: string;
	}[];
}

export interface FinancialAuditResult {
	readonly comparison: VkkFinancialComparison;
	readonly claimedKop: bigint;
	readonly paidForTargetTeethKop: bigint;
	readonly patientDirectPaidKop: bigint;
	readonly effectiveDmsPaidKop: bigint;
}

const clampNonNegative = (v: bigint): bigint => (v < 0n ? 0n : v);

export function auditReclamationFinancialSources(
	input: FinancialAuditInput,
): FinancialAuditResult {
	let cashKop = 0n;
	let cardKop = 0n;
	let bankOrOnlineKop = 0n;
	let dmsPaymentKop = 0n;
	let installmentKop = 0n;
	let otherMethodKop = 0n;
	let totalPatientPaidKop = 0n;

	const paidByInvoiceId = new Map<string, bigint>();
	const paidByVisitId = new Map<string, bigint>();

	for (const pay of input.paymentRows) {
		if (pay.status !== "paid" && pay.status !== "refunded") {
			continue;
		}
		const absAmt = pay.amountKopecks >= 0n ? pay.amountKopecks : -pay.amountKopecks;
		const sign = pay.status === "refunded" ? -1n : 1n;
		const delta = absAmt * sign;
		totalPatientPaidKop += delta;

		if (pay.installmentContractId) {
			installmentKop += delta;
		} else if (pay.method === "cash") {
			cashKop += delta;
		} else if (pay.method === "card") {
			cardKop += delta;
		} else if (pay.method === "bank_transfer" || pay.method === "online") {
			bankOrOnlineKop += delta;
		} else if (pay.method === "insurance") {
			dmsPaymentKop += delta;
		} else {
			otherMethodKop += delta;
		}

		if (pay.invoiceId) {
			paidByInvoiceId.set(
				pay.invoiceId,
				(paidByInvoiceId.get(pay.invoiceId) ?? 0n) + delta,
			);
		}
		if (pay.visitId) {
			paidByVisitId.set(pay.visitId, (paidByVisitId.get(pay.visitId) ?? 0n) + delta);
		}
	}

	totalPatientPaidKop = clampNonNegative(totalPatientPaidKop);
	cashKop = clampNonNegative(cashKop);
	cardKop = clampNonNegative(cardKop);
	bankOrOnlineKop = clampNonNegative(bankOrOnlineKop);
	dmsPaymentKop = clampNonNegative(dmsPaymentKop);
	installmentKop = clampNonNegative(installmentKop);
	otherMethodKop = clampNonNegative(otherMethodKop);

	let dmsRegistryKop = 0n;
	for (const dmsItem of input.dmsItemRows) {
		const accepted =
			dmsItem.insurerAcceptedKopecks > 0n
				? dmsItem.insurerAcceptedKopecks
				: dmsItem.insurerClaimedKopecks;
		dmsRegistryKop += accepted;
	}
	const effectiveDmsPaidKop = dmsPaymentKop > 0n ? dmsPaymentKop : dmsRegistryKop;
	const patientDirectPaidKop = clampNonNegative(totalPatientPaidKop - dmsPaymentKop);

	const targetTreatmentItems = input.treatmentItemRows.filter((it) =>
		input.matchesTargetTooth(it.toothCode),
	);
	const targetInvoiceItems = input.invoiceItemRows.filter((ii) =>
		input.matchesTargetTooth(ii.toothCode),
	);

	let billedForTargetTeethKop = 0n;
	let paidForTargetTeethKop = 0n;

	const accumulateInvoicePaid = (targetByInv: Map<string, bigint>) => {
		for (const [invoiceId, targetSum] of targetByInv.entries()) {
			const inv = input.invoiceRows.find((r) => r.id === invoiceId);
			const invPaid =
				paidByInvoiceId.get(invoiceId) ??
				(inv?.status === "paid" ? inv.totalPriceKopecks : 0n);
			if (invPaid > 0n) {
				paidForTargetTeethKop += invPaid >= targetSum ? targetSum : invPaid;
			}
		}
	};

	if (input.normalizedTeeth.length === 0) {
		paidForTargetTeethKop = patientDirectPaidKop;
		for (const ii of input.invoiceItemRows) {
			billedForTargetTeethKop += ii.totalPriceKopecks;
		}
		if (billedForTargetTeethKop === 0n) {
			for (const ti of input.treatmentItemRows) {
				billedForTargetTeethKop += computeTreatmentItemTotalKopecks(ti);
			}
		}
	} else if (targetInvoiceItems.length > 0) {
		const targetByInv = new Map<string, bigint>();
		for (const ii of targetInvoiceItems) {
			billedForTargetTeethKop += ii.totalPriceKopecks;
			targetByInv.set(
				ii.invoiceId,
				(targetByInv.get(ii.invoiceId) ?? 0n) + ii.totalPriceKopecks,
			);
		}
		accumulateInvoicePaid(targetByInv);
	} else if (targetTreatmentItems.length > 0) {
		const targetByInv = new Map<string, bigint>();
		const targetByVisit = new Map<string, bigint>();
		for (const ti of targetTreatmentItems) {
			const lineKop = computeTreatmentItemTotalKopecks(ti);
			billedForTargetTeethKop += lineKop;
			if (ti.invoiceId) {
				targetByInv.set(ti.invoiceId, (targetByInv.get(ti.invoiceId) ?? 0n) + lineKop);
			} else if (ti.visitId) {
				targetByVisit.set(ti.visitId, (targetByVisit.get(ti.visitId) ?? 0n) + lineKop);
			}
		}
		accumulateInvoicePaid(targetByInv);
		for (const [visitId, targetSum] of targetByVisit.entries()) {
			const vPaid = paidByVisitId.get(visitId) ?? 0n;
			if (vPaid > 0n) {
				paidForTargetTeethKop += vPaid >= targetSum ? targetSum : vPaid;
			}
		}
	}

	const otherTeethPaidKop = clampNonNegative(totalPatientPaidKop - paidForTargetTeethKop);
	const claimedKop = BigInt(input.claimedAmountKopecks ?? 0);
	const refundCeilingKop =
		paidForTargetTeethKop > patientDirectPaidKop
			? patientDirectPaidKop
			: paidForTargetTeethKop;
	const overclaimKop = claimedKop > refundCeilingKop ? claimedKop - refundCeilingKop : 0n;

	const cashRefundProhibitedForCashless =
		cashKop === 0n &&
		claimedKop > 0n &&
		cardKop + bankOrOnlineKop + effectiveDmsPaidKop + installmentKop > 0n;

	const warningsRu: string[] = [];
	if (effectiveDmsPaidKop > 0n && claimedKop > 0n) {
		warningsRu.push(
			"Обнаружена оплата по программе ДМС: страховые суммы не возвращаются на руки пациенту (взаиморасчёт со страховой организацией).",
		);
	}
	if (cashRefundProhibitedForCashless) {
		warningsRu.push(
			"Оплата выполнена безналичным способом (карта / перевод / онлайн): возврат наличными из кассы запрещён — допускается только безналичный возврат плательщику.",
		);
	}
	if (overclaimKop > 0n && otherTeethPaidKop > 0n) {
		warningsRu.push(
			"Заявленная сумма превышает оплаты по спорным зубам и затрагивает другие выполненные позиции плана.",
		);
	} else if (overclaimKop > 0n) {
		warningsRu.push(
			"Заявленная сумма возврата превышает подтверждённые прямые оплаты пациента.",
		);
	}

	return {
		comparison: {
			claimedAmountKopecks: Number(claimedKop),
			billedForTargetTeethKopecks: Number(billedForTargetTeethKop),
			paidForTargetTeethKopecks: Number(paidForTargetTeethKop),
			otherTeethPaidKopecks: Number(otherTeethPaidKop),
			dmsPaidKopecks: Number(effectiveDmsPaidKop),
			patientDirectPaidKopecks: Number(patientDirectPaidKop),
			totalPatientPaidKopecks: Number(totalPatientPaidKop),
			overclaimKopecks: Number(overclaimKop),
			hasOverclaim: overclaimKop > 0n,
			cashRefundProhibitedForCashless,
			byMethodKopecks: {
				cashKopecks: Number(cashKop),
				cardKopecks: Number(cardKop),
				bankOrOnlineKopecks: Number(bankOrOnlineKop),
				dmsInsuranceKopecks: Number(effectiveDmsPaidKop),
				installmentKopecks: Number(installmentKop),
				otherKopecks: Number(otherMethodKop),
			},
			warningsRu,
		},
		claimedKop,
		paidForTargetTeethKop,
		patientDirectPaidKop,
		effectiveDmsPaidKop,
	};
}
