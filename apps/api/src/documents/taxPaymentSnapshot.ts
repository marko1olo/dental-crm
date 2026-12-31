import type {
	GeneratedDocument,
	Payment,
	TaxPaymentSnapshot,
} from "@dental/shared";
import {
	extractTaxYearFromDate,
	isDmsInsurancePayment,
	isNonMedicalGood,
	kopecksToNumericString,
	parseKopecks,
	sumKopecks,
} from "@dental/shared";
import { alreadyRefundedKopecksForPayment } from "./documentGuards/paymentReceiptAndRefundGuards.js";

type PaymentWithOptionalKopecks = Payment & {
	amountKopecks?: number | bigint | null | undefined;
};

function readOptionalAmountKopecks(payment: Payment): number | undefined {
	const rawKop: unknown = Reflect.get(payment, "amountKopecks");
	if (typeof rawKop === "bigint") {
		return Number(rawKop);
	}
	if (typeof rawKop === "number" && Number.isFinite(rawKop)) {
		return Math.round(rawKop);
	}
	return undefined;
}

function paymentAmountKopecks(payment: Payment): number {
	const explicit = readOptionalAmountKopecks(payment);
	return explicit !== undefined ? explicit : parseKopecks(payment.amountRub);
}

const taxDocumentSnapshotKinds = new Set<GeneratedDocument["kind"]>([
	"tax_deduction_certificate",
	"legacy_tax_deduction_certificate",
	"tax_deduction_registry",
]);

const duplicateSensitiveTaxCertificateKinds = new Set<
	GeneratedDocument["kind"]
>(["tax_deduction_certificate", "legacy_tax_deduction_certificate"]);

export function taxDocumentUsesPaymentSnapshot(
	kind: GeneratedDocument["kind"],
): boolean {
	return taxDocumentSnapshotKinds.has(kind);
}

export function taxDocumentDuplicateSensitive(
	kind: GeneratedDocument["kind"],
): boolean {
	return duplicateSensitiveTaxCertificateKinds.has(kind);
}

export function taxPaymentYear(
	payment: Payment,
	clinicTimezone?: string | null | undefined,
): number | null {
	const sourceDate = payment.fiscalReceiptIssuedAt || payment.paidAt;
	if (!sourceDate || !sourceDate.trim()) return null;
	const extracted = extractTaxYearFromDate(sourceDate, clinicTimezone);
	return Number.isNaN(extracted) ? null : extracted;
}

function taxPaymentReceiptKey(
	payment: Pick<Payment, "id" | "fiscalReceiptNumber">,
): string {
	return payment.fiscalReceiptNumber?.trim() || payment.id;
}

function clonePayment(payment: Payment): Payment {
	return structuredClone(payment);
}

function normalizedInn(value: string | null | undefined): string | null {
	return value?.replace(/\D+/g, "") || null;
}

function sameTaxDocumentScope(
	left: GeneratedDocument,
	right: GeneratedDocument,
): boolean {
	return (
		right.id !== left.id &&
		right.organizationId === left.organizationId &&
		right.status === "issued" &&
		right.kind === left.kind &&
		right.patientId === left.patientId &&
		right.taxYear === left.taxYear
	);
}

function selectedPaymentIdsForTaxDocument(
	document: GeneratedDocument,
): Set<string> {
	return new Set(
		document.payload?.taxPaymentSelection?.selectedPaymentIds ?? [],
	);
}

export const NON_MEDICAL_CALCULATION_SUBJECTS = new Set<string>([
	"commodity",
	"goods",
	"goods_with_marking",
	"goods_without_marking",
	"excisable_goods_with_marking",
	"excisable_goods_without_marking",
]);

function readOptionalStringProp(obj: object, key: string): string | undefined {
	const val = Reflect.get(obj, key);
	return typeof val === "string" && val.trim().length > 0 ? val : undefined;
}

export function isRetailOrNonMedicalPayment(payment: Payment): boolean {
	if (Reflect.get(payment, "isRetailSale") === true) {
		return true;
	}
	const calcSubject = payment.fiscalReceipt?.calculationSubject;
	if (typeof calcSubject === "string" && NON_MEDICAL_CALCULATION_SUBJECTS.has(calcSubject)) {
		return true;
	}
	const serviceName = readOptionalStringProp(payment, "serviceName");
	const category = readOptionalStringProp(payment, "category");
	if ((serviceName || category) && isNonMedicalGood(serviceName, category)) {
		return true;
	}
	const noteLower = (payment.note ?? "").toLowerCase();
	if (
		payment.method === "certificate" ||
		noteLower.includes("бонус") ||
		noteLower.includes("сертификат") ||
		noteLower.includes("подарочн")
	) {
		return true;
	}
	if (
		calcSubject !== "service" &&
		(noteLower.includes("розничн") ||
			noteLower.includes("покупка у стойки") ||
			noteLower.includes("сопутствующий товар") ||
			noteLower.includes("walk-in retail"))
	) {
		return true;
	}
	const rawItems =
		Reflect.get(payment, "items") ??
		Reflect.get(payment, "positions") ??
		Reflect.get(payment, "serviceLines") ??
		(payment.fiscalReceipt ? Reflect.get(payment.fiscalReceipt, "items") : undefined);
	if (Array.isArray(rawItems) && rawItems.length > 0) {
		const itemRecords = rawItems.filter(
			(it): it is Record<string, unknown> => Boolean(it) && typeof it === "object",
		);
		if (
			itemRecords.length > 0 &&
			itemRecords.every(
				(it) =>
					Reflect.get(it, "isMedicalTaxDeductible") === false ||
					isNonMedicalGood(
						typeof it.name === "string" ? it.name : undefined,
						typeof it.category === "string" ? it.category : undefined,
					),
			)
		) {
			return true;
		}
	}
	return false;
}

function readRefundParentPaymentId(payment: Payment): string | null {
	const directParent = Reflect.get(payment, "parentPaymentId");
	if (typeof directParent === "string" && directParent.trim().length > 0) {
		return directParent.trim();
	}
	const noteMatch = /\[ref:([^\]]+)\]/.exec(payment.note ?? "");
	return noteMatch?.[1]?.trim() || null;
}

function paymentMatchesDocumentTaxScope(
	document: GeneratedDocument,
	payment: Payment,
	clinicTimezone?: string | null | undefined,
): boolean {
	const fr = payment.fiscalReceipt;
	const isAdvanceTopup =
		(fr !== null &&
			typeof fr === "object" &&
			(Reflect.get(fr, "isPersonalAdvanceTopup") === true ||
				Reflect.get(fr, "calculationMethod") === "advance")) ||
		(payment.note ?? "").toLowerCase().includes("внесение аванс");
	return (
		payment.patientId === document.patientId &&
		payment.status === "paid" &&
		paymentAmountKopecks(payment) > 0 &&
		!isAdvanceTopup &&
		!isDmsInsurancePayment(payment.method, payment.note ?? undefined) &&
		!isRetailOrNonMedicalPayment(payment) &&
		taxPaymentYear(payment, clinicTimezone) === document.taxYear &&
		(!normalizedInn(document.taxPayerInn) ||
			!normalizedInn(payment.payerInn) ||
			normalizedInn(payment.payerInn) === normalizedInn(document.taxPayerInn))
	);
}

function baseTaxPaymentsForDocument(
	document: GeneratedDocument,
	payments: readonly Payment[],
	documents: readonly GeneratedDocument[] = [],
	clinicTimezone?: string | null | undefined,
): Payment[] {
	if (!document.taxYear) return [];
	const selectedPaymentIds = selectedPaymentIdsForTaxDocument(document);
	const matchingPayments = payments.filter((payment) =>
		paymentMatchesDocumentTaxScope(document, payment, clinicTimezone),
	);
	let scoped: Payment[];
	if (taxDocumentUsesPaymentSnapshot(document.kind)) {
		scoped = selectedPaymentIds.size
			? matchingPayments.filter((payment) => selectedPaymentIds.has(payment.id))
			: matchingPayments;
	} else {
		const linkedPayments = matchingPayments.filter(
			(payment) => payment.documentId === document.id,
		);
		scoped = linkedPayments.length ? linkedPayments : matchingPayments;
	}

	// Собираем отрицательные кассовые возвраты того же пациента и налогового года (BIGINT копейки)
	const sameYearRefundedParentIds = new Set<string>();
	for (const p of payments) {
		if (
			p.patientId === document.patientId &&
			p.status === "refunded" &&
			paymentAmountKopecks(p) > 0 &&
			taxPaymentYear(p, clinicTimezone) === document.taxYear
		) {
			sameYearRefundedParentIds.add(p.id);
		}
	}
	const linkedRefundKopByParentId = new Map<string, bigint>();
	const unlinkedRefundByCode = { code1: 0n, code2: 0n, any: 0n };
	for (const p of payments) {
		if (p.patientId !== document.patientId) continue;
		const amtKop = paymentAmountKopecks(p);
		if (amtKop >= 0) continue;
		if (taxPaymentYear(p, clinicTimezone) !== document.taxYear) continue;
		if (
			normalizedInn(document.taxPayerInn) &&
			normalizedInn(p.payerInn) &&
			normalizedInn(p.payerInn) !== normalizedInn(document.taxPayerInn)
		) {
			continue;
		}
		const absRefundBi = BigInt(-amtKop);
		const parentId = readRefundParentPaymentId(p);
		if (parentId) {
			if (sameYearRefundedParentIds.has(parentId)) continue;
			linkedRefundKopByParentId.set(
				parentId,
				(linkedRefundKopByParentId.get(parentId) ?? 0n) + absRefundBi,
			);
		} else if (p.taxDeductionCode === "2") {
			unlinkedRefundByCode.code2 += absRefundBi;
		} else if (p.taxDeductionCode === "1") {
			unlinkedRefundByCode.code1 += absRefundBi;
		} else {
			unlinkedRefundByCode.any += absRefundBi;
		}
	}

	const netPayments: Payment[] = [];
	for (const payment of scoped) {
		let grossKopBi = BigInt(paymentAmountKopecks(payment));
		const rawItems = payment.fiscalReceipt
			? Reflect.get(payment.fiscalReceipt, "items")
			: undefined;
		if (Array.isArray(rawItems) && rawItems.length > 0) {
			let medSumKop = 0;
			let nonMedCount = 0;
			let totalItemKop = 0;
			for (const item of rawItems) {
				if (!item || typeof item !== "object") continue;
				const amtKop = Reflect.get(item, "amountKopecks");
				if (typeof amtKop !== "number" || amtKop <= 0) continue;
				totalItemKop += amtKop;
				const explicitMed = Reflect.get(item, "isMedicalTaxDeductible");
				const subj = Reflect.get(item, "subject");
				const name = Reflect.get(item, "name");
				const cat = Reflect.get(item, "category");
				const isNonMed =
					explicitMed === false ||
					(typeof subj === "string" && NON_MEDICAL_CALCULATION_SUBJECTS.has(subj)) ||
					isNonMedicalGood(
						typeof name === "string" ? name : undefined,
						typeof cat === "string" ? cat : undefined,
					);
				if (isNonMed) {
					nonMedCount += 1;
				} else {
					medSumKop += amtKop;
				}
			}
			if (nonMedCount > 0 && totalItemKop > 0) {
				if (medSumKop <= 0) continue;
				const medSumBi = BigInt(medSumKop);
				grossKopBi = grossKopBi < medSumBi ? grossKopBi : medSumBi;
			}
		}
		const docRefundedKopBi = documents.length
			? BigInt(alreadyRefundedKopecksForPayment(payment.id, documents))
			: 0n;
		const linkedCashboxRefundKopBi = linkedRefundKopByParentId.get(payment.id) ?? 0n;
		const effectiveDirectRefundBi =
			docRefundedKopBi > linkedCashboxRefundKopBi
				? docRefundedKopBi
				: linkedCashboxRefundKopBi;
		let netKopBi =
			grossKopBi > effectiveDirectRefundBi ? grossKopBi - effectiveDirectRefundBi : 0n;

		// Применяем несвязанные отрицательные возвраты того же кода (BIGINT копейки, пол 0n)
		if (netKopBi > 0n) {
			if (payment.taxDeductionCode === "2" && unlinkedRefundByCode.code2 > 0n) {
				const deduct =
					unlinkedRefundByCode.code2 < netKopBi ? unlinkedRefundByCode.code2 : netKopBi;
				netKopBi -= deduct;
				unlinkedRefundByCode.code2 -= deduct;
			} else if (payment.taxDeductionCode !== "2" && unlinkedRefundByCode.code1 > 0n) {
				const deduct =
					unlinkedRefundByCode.code1 < netKopBi ? unlinkedRefundByCode.code1 : netKopBi;
				netKopBi -= deduct;
				unlinkedRefundByCode.code1 -= deduct;
			}
		}
		if (netKopBi > 0n && unlinkedRefundByCode.any > 0n) {
			const deduct =
				unlinkedRefundByCode.any < netKopBi ? unlinkedRefundByCode.any : netKopBi;
			netKopBi -= deduct;
			unlinkedRefundByCode.any -= deduct;
		}

		if (netKopBi <= 0n) continue;
		const netKop = Number(netKopBi);
		const hasExplicitKopecks = readOptionalAmountKopecks(payment) !== undefined;
		if (
			effectiveDirectRefundBi > 0n ||
			hasExplicitKopecks ||
			netKop !== paymentAmountKopecks(payment)
		) {
			const cloned: PaymentWithOptionalKopecks = clonePayment(payment);
			cloned.amountKopecks = netKop;
			cloned.amountRub = Number(kopecksToNumericString(netKop));
			netPayments.push(cloned);
		} else {
			netPayments.push(payment);
		}
	}
	return netPayments;
}

function snapshotPaymentsForDocument(
	document: GeneratedDocument,
): Payment[] | null {
	const snapshot = document.taxPaymentSnapshot;
	if (!snapshot?.payments?.length) return null;
	return snapshot.payments.map(clonePayment);
}

export function taxPaymentsForDocumentScope(
	document: GeneratedDocument,
	payments: readonly Payment[],
	documents: readonly GeneratedDocument[] = [],
	clinicTimezone?: string | null | undefined,
): Payment[] {
	return (
		snapshotPaymentsForDocument(document) ??
		baseTaxPaymentsForDocument(document, payments, documents, clinicTimezone)
	);
}

export function receiptKeysForTaxDocument(
	document: GeneratedDocument,
	payments: readonly Payment[],
): Set<string> {
	return new Set(
		taxPaymentsForDocumentScope(document, payments)
			.map(taxPaymentReceiptKey)
			.filter(Boolean),
	);
}

export function paymentIdsForTaxDocument(
	document: GeneratedDocument,
	payments: readonly Payment[],
): Set<string> {
	return new Set(
		taxPaymentsForDocumentScope(document, payments)
			.map((payment) => payment.id)
			.filter(Boolean),
	);
}

function coveredIdentifiersForIssuedTaxCertificates(
	document: GeneratedDocument,
	documents: readonly GeneratedDocument[],
	payments: readonly Payment[],
): { paymentIds: Set<string>; fiscalReceiptKeys: Set<string> } {
	const paymentIds = new Set<string>();
	const fiscalReceiptKeys = new Set<string>();

	if (!taxDocumentDuplicateSensitive(document.kind) || !document.taxYear) {
		return { paymentIds, fiscalReceiptKeys };
	}

	for (const candidate of documents) {
		if (!sameTaxDocumentScope(document, candidate)) continue;
		for (const paymentId of candidate.taxPaymentSnapshot?.paymentIds ?? []) {
			paymentIds.add(paymentId);
		}
		for (const key of candidate.taxPaymentSnapshot?.fiscalReceiptKeys ?? []) {
			fiscalReceiptKeys.add(key);
		}
		for (const payment of taxPaymentsForDocumentScope(candidate, payments)) {
			paymentIds.add(payment.id);
			fiscalReceiptKeys.add(taxPaymentReceiptKey(payment));
		}
	}

	return { paymentIds, fiscalReceiptKeys };
}

export function taxPaymentsForIssueSnapshot(
	document: GeneratedDocument,
	payments: readonly Payment[],
	documents: readonly GeneratedDocument[],
	clinicTimezone?: string | null | undefined,
): Payment[] {
	const selectedPayments = baseTaxPaymentsForDocument(
		document,
		payments,
		documents,
		clinicTimezone,
	);
	if (!taxDocumentDuplicateSensitive(document.kind)) {
		return selectedPayments;
	}

	const covered = coveredIdentifiersForIssuedTaxCertificates(
		document,
		documents,
		payments,
	);
	return selectedPayments.filter(
		(payment) =>
			!covered.paymentIds.has(payment.id) &&
			!covered.fiscalReceiptKeys.has(taxPaymentReceiptKey(payment)),
	);
}

export function buildTaxPaymentSnapshotForIssue(
	document: GeneratedDocument,
	payments: readonly Payment[],
	documents: readonly GeneratedDocument[],
	clinicTimezone?: string | null | undefined,
): TaxPaymentSnapshot | null {
	if (!taxDocumentUsesPaymentSnapshot(document.kind) || !document.taxYear)
		return null;

	const selectedPayments = taxPaymentsForIssueSnapshot(
		document,
		payments,
		documents,
		clinicTimezone,
	);
	if (!selectedPayments.length) return null;

	const snapshotPayments = selectedPayments.map(clonePayment);
	return {
		createdAt: new Date().toISOString(),
		taxYear: document.taxYear,
		taxPayerInn: normalizedInn(document.taxPayerInn),
		paymentIds: snapshotPayments.map((payment) => payment.id),
		fiscalReceiptKeys: snapshotPayments.map(taxPaymentReceiptKey),
		payments: snapshotPayments,
	};
}

/**
 * Итог справки для налогового вычета.
 *
 * БЫЛО: `payments.reduce((total, p) => total + p.amountRub, 0)` — сложение в
 * двоичной плавающей точке. Двадцать приёмов по 55,55 давали не 1111, а
 * 1110.9999999999995; десять по 1010,10 — 10101.000000000002. Это число уходит
 * в `totalAmountRub` документа (routes/documents.ts, `taxSnapshotDocument`),
 * оттуда в печатную форму, в PDF и в SHA-256 выданного снимка. Справку человек
 * несёт в налоговую, и её итог обязан быть равен сумме её же строк — не
 * «примерно равен».
 *
 * Считается целыми копейками через @dental/shared (`parseKopecks` + `sumKopecks`),
 * то есть сложением целых чисел, а результат приводится обратно в рубли через
 * ту же строку numeric(12, 2), которая лежит в колонке базы. Своей арифметики
 * денег здесь нет и быть не должно.
 */
export function taxPaymentSnapshotTotalRub(
	snapshot: TaxPaymentSnapshot,
): number {
	const totalKopecks = sumKopecks(
		snapshot.payments.map((payment) => paymentAmountKopecks(payment)),
	);
	return Number(kopecksToNumericString(totalKopecks));
}
