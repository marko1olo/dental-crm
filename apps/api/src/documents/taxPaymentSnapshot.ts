import type {
	GeneratedDocument,
	Payment,
	TaxPaymentSnapshot,
} from "@dental/shared";
import {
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

export function taxPaymentYear(payment: Payment): number | null {
	const sourceDate = payment.fiscalReceiptIssuedAt || payment.paidAt;
	if (!sourceDate) return null;
	const explicitYear = /^(\d{4})/.exec(sourceDate)?.[1];
	if (explicitYear) return Number(explicitYear);
	const parsed = new Date(sourceDate);
	return Number.isNaN(parsed.getTime()) ? null : parsed.getFullYear();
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

const NON_MEDICAL_CALCULATION_SUBJECTS = new Set<string>([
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

function paymentMatchesDocumentTaxScope(
	document: GeneratedDocument,
	payment: Payment,
): boolean {
	return (
		payment.patientId === document.patientId &&
		payment.status === "paid" &&
		paymentAmountKopecks(payment) > 0 &&
		!isDmsInsurancePayment(payment.method, payment.note ?? undefined) &&
		!isRetailOrNonMedicalPayment(payment) &&
		taxPaymentYear(payment) === document.taxYear &&
		(!normalizedInn(document.taxPayerInn) ||
			!normalizedInn(payment.payerInn) ||
			normalizedInn(payment.payerInn) === normalizedInn(document.taxPayerInn))
	);
}

function baseTaxPaymentsForDocument(
	document: GeneratedDocument,
	payments: readonly Payment[],
	documents: readonly GeneratedDocument[] = [],
): Payment[] {
	if (!document.taxYear) return [];
	const selectedPaymentIds = selectedPaymentIdsForTaxDocument(document);
	const matchingPayments = payments.filter((payment) =>
		paymentMatchesDocumentTaxScope(document, payment),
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

	const netPayments: Payment[] = [];
	for (const payment of scoped) {
		let grossKop = paymentAmountKopecks(payment);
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
				grossKop = Math.min(grossKop, medSumKop);
			}
		}
		const refundedKop = documents.length
			? alreadyRefundedKopecksForPayment(payment.id, documents)
			: 0;
		const netKop = Math.max(0, grossKop - refundedKop);
		if (netKop <= 0) continue;
		const hasExplicitKopecks = readOptionalAmountKopecks(payment) !== undefined;
		if (refundedKop > 0 || hasExplicitKopecks || grossKop !== paymentAmountKopecks(payment)) {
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
): Payment[] {
	return (
		snapshotPaymentsForDocument(document) ??
		baseTaxPaymentsForDocument(document, payments, documents)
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
): Payment[] {
	const selectedPayments = baseTaxPaymentsForDocument(
		document,
		payments,
		documents,
	);
	if (!taxDocumentDuplicateSensitive(document.kind)) {
		return selectedPayments;
	}

	// БЫЛО: при явно выбранных платежах функция возвращалась здесь досрочно, не
	// сверяясь с уже выданными справками. А для справок без явного выбора
	// baseTaxPaymentsForDocument отдаёт пустой список (см. ветку snapshot-видов),
	// и фильтр ниже всегда работал по пустому массиву. То есть защита от
	// повторного включения платежа не срабатывала ни на одном пути:
	// coveredIdentifiersForIssuedTaxCertificates была мёртвым кодом, и один и тот
	// же чек мог попасть в две выданные справки за один налоговый год.
	//
	// Своих платежей документ при этом не теряет: sameTaxDocumentScope исключает
	// сам документ по id и учитывает только уже выданные (issued) справки того же
	// вида, пациента и года.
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
): TaxPaymentSnapshot | null {
	if (!taxDocumentUsesPaymentSnapshot(document.kind) || !document.taxYear)
		return null;

	const selectedPayments = taxPaymentsForIssueSnapshot(
		document,
		payments,
		documents,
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
