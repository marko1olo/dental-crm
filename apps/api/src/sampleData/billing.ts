/**
 * @file billing.ts
 * @description Layer 2: Billing summary, checklists, payments, fiscal receipts.
 */
import { randomUUID } from "node:crypto";
import { inMemoryDomainState } from "./domainState.js";
import { normalizeDateOnlyInput } from "./organizations.js";
import { recordAuditEvent } from "./audit.js";


import {
	type BillingSummary,
	type CreatePaymentInput,
	type Payment,
	type TreatmentPlanItem,
	type UiPreferences,
	type Visit,
	normalizePaymentMethod,
} from "@dental/shared";
import {
	kopecksToRubles,
	multiplyKopecksFractional,
	rublesToKopecks,
} from "@dental/shared/money";
import { PENDING_PATIENT_INVOICE_STATUSES, type DomainState } from "../types/domainState.js";
import {
	buildPatientLedgers,
	buildVisitLedger,
	MoneyPrecisionError,
	QuantityContractError,
	rublesFromKopecks,
	type VisitLedger,
	visitOutstandingKopecks,
	visitOverpaidKopecks,
} from "../money/patientDebt.js";
import { buildVisitCloseChecklist, type VisitCloseChecklistFacts } from "../visitCloseChecklist.js";
import { getServiceCatalogItem, serviceCatalog, serviceCatalogMap } from "./priceList.js";
import { treatmentPlanItems } from "./clinicalRecords.js";
import { buildClinicalRuleSummary } from "./clinicalRules.js";
import { documents, cleanNullableText } from "./documents.js";
import { organizationId, marinaPatientId, activeVisitId, nowIso } from "./fixtureIds.js";
import { persistMutableState } from "./stateNotifier.js";

export const payments: Payment[] = [
	{
		id: "baf18e54-608e-4bc5-9f20-57df0f742795",
		organizationId,
		patientId: marinaPatientId,
		visitId: activeVisitId,
		documentId: "59b724c7-c988-45a7-91d8-1ad11a6e74c7",
		amountRub: 3000,
		method: "card",
		status: "paid",
		paidAt: "2026-05-12T10:05:00+04:00",
		createdAt: nowIso,
		fiscalReceiptNumber: "FN-2026-000001",
		fiscalReceiptIssuedAt: "2026-05-12T10:05:00+04:00",
		fiscalReceiptUrl: "https://example.com/fiscal/FN-2026-000001",
		fiscalReceipt: {
			fn: "9287440300000001",
			fd: "123456",
			fpd: "9876543210",
			cashierName: "Администратор DENTE",
			receiptUrl: "https://example.com/fiscal/FN-2026-000001",
			operationType: "income",
		},
		payerFullName: "Иванова Марина Сергеевна",
		payerInn: "123456789012",
		payerBirthDate: "1988-04-21",
		payerIdentityDocument: "паспорт РФ 3600 000000, выдан 01.01.2018",
		payerRelationship: "пациент",
		taxDeductionCode: "1",
		note: "Частичная оплата лечения 36.",
	},
];

let uiPreferences: UiPreferences | null = null;


function roundToKopecks(value: number): number {
	return Number.isFinite(value) ? kopecksToRubles(rublesToKopecks(value)) : 0;
}

function treatmentLineTotalKopecks(item: TreatmentPlanItem): number {
	return Math.max(
		0,
		multiplyKopecksFractional(
			rublesToKopecks(item.unitPriceRub),
			Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0,
		) - rublesToKopecks(item.discountRub),
	);
}

export function buildBillingSummary(
	state: DomainState = inMemoryDomainState,
): BillingSummary {
	const { treatmentPlanItems, payments, documents } = state;
	let totalPlannedKop = 0;
	let totalDiscountKop = 0;
	let taxDeductionEligibleKop = 0;
	let openTreatmentItems = 0;

	for (let i = 0; i < treatmentPlanItems.length; i++) {
		const item = treatmentPlanItems[i];
		if (!item || item.status === "cancelled") continue;

		const lineTotalKop = treatmentLineTotalKopecks(item);
		totalPlannedKop += lineTotalKop;
		totalDiscountKop += rublesToKopecks(item.discountRub);

		const service = getServiceCatalogItem(item.serviceId, state);
		if (service?.taxDeductible) {
			taxDeductionEligibleKop += lineTotalKop;
		}

		if (item.status !== "completed") {
			openTreatmentItems += 1;
		}
	}

	const activeStandaloneInvoices = (state.patientInvoices ?? []).filter(
		(inv) => !inv.isTrainingSandbox,
	);
	const ledgers = buildPatientLedgers(
		treatmentPlanItems,
		payments,
		activeStandaloneInvoices.length > 0
			? { standaloneInvoices: activeStandaloneInvoices }
			: undefined,
	);
	let totalPaidKop = 0;
	let ledgerChargedKop = 0;
	for (const ledger of ledgers.values()) {
		totalPaidKop += ledger.paidKopecks;
		ledgerChargedKop += ledger.chargedKopecks;
	}
	if (activeStandaloneInvoices.length > 0 && ledgerChargedKop > totalPlannedKop) {
		totalPlannedKop = ledgerChargedKop;
	}
	const paidDocumentIds = new Set<string>();
	const paidByInvoiceKop = new Map<string, bigint>();
	const paidByPatientKop = new Map<string, bigint>();
	for (let i = 0; i < payments.length; i++) {
		const payment = payments[i];
		if (!payment) continue;
		if (payment.status === "paid" && payment.documentId) {
			paidDocumentIds.add(payment.documentId);
			const prev = paidByInvoiceKop.get(payment.documentId) ?? 0n;
			paidByInvoiceKop.set(
				payment.documentId,
				prev + BigInt(rublesToKopecks(payment.amountRub)),
			);
		}
	}
	for (const ledger of ledgers.values()) {
		paidByPatientKop.set(ledger.patientId, BigInt(ledger.paidKopecks));
	}

	// Tax deduction eligibility (НК РФ ст. 219) is computed PER PATIENT and capped by
	// that patient's paid amount minus any standalone (non-catalog) invoices charged to
	// them, so paying an unrelated cosmetic/non-eligible standalone invoice NEVER inflates
	// tax deduction eligibility for another patient or unpaid eligible treatment items.
	const eligibleByPatientKop = new Map<string, bigint>();
	const standaloneInvoiceChargedByPatientKop = new Map<string, bigint>();
	const coveredPatientInvoiceKeys = new Set<string>();
	const coveredPatientVisitKeys = new Set<string>();
	for (let i = 0; i < treatmentPlanItems.length; i++) {
		const item = treatmentPlanItems[i];
		if (!item || item.status === "cancelled") continue;
		if (item.visitId) {
			coveredPatientVisitKeys.add(`${item.patientId}::${item.visitId}`);
		}
		const service = getServiceCatalogItem(item.serviceId, state);
		if (!service?.taxDeductible) continue;
		const lineKop = BigInt(treatmentLineTotalKopecks(item));
		eligibleByPatientKop.set(
			item.patientId,
			(eligibleByPatientKop.get(item.patientId) ?? 0n) + lineKop,
		);
	}
	for (const inv of activeStandaloneInvoices) {
		const statusNorm = inv.status.trim().toLowerCase();
		if (
			statusNorm === "draft" ||
			statusNorm === "cancelled" ||
			statusNorm === "voided" ||
			statusNorm === "refunded"
		) {
			continue;
		}
		if (coveredPatientInvoiceKeys.has(`${inv.patientId}::${inv.id}`)) continue;
		if (inv.visitId && coveredPatientVisitKeys.has(`${inv.patientId}::${inv.visitId}`)) {
			continue;
		}
		const invKop =
			typeof inv.totalPriceKopecks === "bigint"
				? inv.totalPriceKopecks
				: BigInt(inv.totalPriceKopecks);
		if (invKop > 0n) {
			standaloneInvoiceChargedByPatientKop.set(
				inv.patientId,
				(standaloneInvoiceChargedByPatientKop.get(inv.patientId) ?? 0n) + invKop,
			);
		}
	}
	let paidEligibleTaxKopBig = 0n;
	for (const [patientId, eligibleKop] of eligibleByPatientKop.entries()) {
		const patientPaidKop = paidByPatientKop.get(patientId) ?? 0n;
		const nonCatalogStandaloneKop =
			standaloneInvoiceChargedByPatientKop.get(patientId) ?? 0n;
		const paidTowardCatalogKop =
			patientPaidKop > nonCatalogStandaloneKop
				? patientPaidKop - nonCatalogStandaloneKop
				: 0n;
		if (paidTowardCatalogKop > 0n) {
			paidEligibleTaxKopBig +=
				paidTowardCatalogKop < eligibleKop ? paidTowardCatalogKop : eligibleKop;
		}
	}
	const paidEligibleTaxKop = Number(paidEligibleTaxKopBig);

	let draftDocumentAmountKop = 0;
	let unpaidDocuments = 0;
	const countedUnpaidIds = new Set<string>();
	for (let i = 0; i < documents.length; i++) {
		const document = documents[i];
		if (!document) continue;

		if (document.status === "draft") {
			const amountKop = rublesToKopecks(document.totalAmountRub ?? 0);
			draftDocumentAmountKop += amountKop;

			if (amountKop > 0 && !paidDocumentIds.has(document.id)) {
				unpaidDocuments += 1;
				countedUnpaidIds.add(document.id);
			}
		}
	}

	// Count standalone unpaid invoices (`patient_invoices`) matching pendingInvoicesHandler SSOT
	// (`draft` | `issued` | `partially_paid`), excluding invoices already fully covered by paid payments.
	for (const inv of activeStandaloneInvoices) {
		if (countedUnpaidIds.has(inv.id)) continue;
		const statusNorm = inv.status.trim().toLowerCase();
		if (!PENDING_PATIENT_INVOICE_STATUSES.has(statusNorm)) continue;
		const invKop =
			typeof inv.totalPriceKopecks === "bigint"
				? inv.totalPriceKopecks
				: BigInt(inv.totalPriceKopecks);
		if (invKop <= 0n) continue;
		const coveredKop = paidByInvoiceKop.get(inv.id) ?? 0n;
		if (coveredKop >= invKop) continue;
		unpaidDocuments += 1;
		countedUnpaidIds.add(inv.id);
	}

	return {
		totalPlannedRub: roundToKopecks(kopecksToRubles(totalPlannedKop)),
		totalDiscountRub: roundToKopecks(kopecksToRubles(totalDiscountKop)),
		totalPaidRub: roundToKopecks(kopecksToRubles(totalPaidKop)),
		totalDueRub: Math.max(0, roundToKopecks(kopecksToRubles(totalPlannedKop - totalPaidKop))),
		taxDeductionEligibleRub: roundToKopecks(kopecksToRubles(paidEligibleTaxKop)),
		draftDocumentAmountRub: roundToKopecks(kopecksToRubles(draftDocumentAmountKop)),
		openTreatmentItems,
		unpaidDocuments,
	};
}

/**
 * Деньги ЭТОГО приёма для карточки закрытия — через единый дом формулы долга.
 *
 * ЧТО БЫЛО НЕ ТАК. Здесь стояло `billing: buildBillingSummary()`. Эта функция не
 * принимает аргументов и складывает ВСЕ позиции лечения и ВСЕ платежи клиники,
 * вычитая одно из другого одним действием (`:1349`, `totalDueRub`). Приём в
 * расчёт не входил вообще, поэтому карточка любого приёма показывала одно и то же
 * число — нетто по клинике. Замер на живой базе 2026-07-29: 51 400,00 ₽ во всех
 * десяти приёмах клиники `d0000000-…-d001`, включая приём `…-000000000401`, где
 * получено 5 400,00 из 5 400,00. Разбор величины и приговор ей —
 * `.agents/lead/recon-debt-formula-sprawl.md` (место #3, «иная семантика: нетто
 * по клинике, а не долг пациента»).
 *
 * ШЕСТОЙ ФОРМУЛЫ ЗДЕСЬ НЕ ЗАВЕДЕНО. Сальдо приёма считает
 * `money/patientDebt.ts` (`buildVisitLedger`) — тот же дом, что отвечает на
 * вопросы про пациента и клинику, и та же первичная величина
 * `назначено − оплачено`. В этом файле осталась только пересадка полей
 * коллекций в строки модуля.
 *
 * ПОЧЕМУ ОТКАЗ МОДУЛЯ ЛОВИТСЯ, А НЕ ЛЕТИТ НАВЕРХ. Модуль отвергает суммы,
 * потерявшие точность, и нецелое количество — это правильно для расчёта, но эти
 * факты собираются в том числе на пути ПОДПИСАНИЯ приёма, где исключение
 * означает HTTP 500 на уже подписанной карте (ровно тот дефект, из-за которого
 * появился `visitCloseChecklist.ts`; см. `db/visitsQuery.ts`,
 * `VisitSignedResponseIncompleteError`). Врач теряет подтверждение подписи из-за
 * испорченной цены в чужой позиции — цена несоразмерная. Поэтому отказ
 * превращается в честное «остаток по приёму не рассчитан» С ПРИЧИНОЙ: галочка
 * остаётся незакрытой, число не выдумывается, а причина уходит на экран
 * администратору. Любая ДРУГАЯ ошибка летит наверх как раньше.
 */
function visitBillingChecklistFacts(
	visit: Visit,
	state: DomainState = inMemoryDomainState,
): VisitCloseChecklistFacts["billing"] {
	const { treatmentPlanItems, payments } = state;
	let ledger: VisitLedger;
	try {
		ledger = buildVisitLedger(visit.id, treatmentPlanItems, payments);
	} catch (error) {
		if (
			error instanceof MoneyPrecisionError ||
			error instanceof QuantityContractError
		) {
			return { known: false, reason: error.message };
		}
		throw error;
	}

	const outstandingKopecks = visitOutstandingKopecks(ledger);
	const overpaidKopecks = visitOverpaidKopecks(ledger);
	if (outstandingKopecks === null || overpaidKopecks === null) {
		// «Ноль» и «неизвестно» — разные ответы, и второй обязан выглядеть иначе.
		return {
			known: false,
			reason:
				"по приёму не заведено ни одной позиции лечения и ни одной оплаты. " +
				"Свяжите позиции плана и платежи с этим приёмом, иначе закрывать оплату нечем.",
		};
	}

	return {
		known: true,
		outstandingKopecks,
		overpaidKopecks,
		billedLineCount: ledger.billedLineCount,
		paidPaymentCount: ledger.paidPaymentCount,
	};
}

/**
 * Факты для карточки закрытия КОНКРЕТНОГО приёма.
 *
 * Сам расчёт переехал в visitCloseChecklist.ts и он один на весь проект. Здесь
 * остался только сбор данных из доменных коллекций — тех же, что читались
 * раньше, поэтому главный экран собирается прежним. Разница в одном: приём
 * передаётся аргументом, а не берётся из общей переменной `activeVisit`.
 *
 * Почему это важно: слой доступа к базе (db/visitsQuery.ts) подписывает
 * КОНКРЕТНЫЙ приём и обязан отдать карточку именно по нему. Пока приём брался из
 * общего состояния, воспользоваться этим расчётом он не мог — и врач на
 * подписании карты получал HTTP 500 при уже подписанном приёме.
 *
 * ЭКСПОРТИРУЕТСЯ РАДИ ЕДИНСТВЕННОГО СБОРЩИКА ФАКТОВ. Слой доступа собирал этот
 * же объект своим литералом (`db/visitsQuery.ts`), то есть сборка фактов
 * существовала в двух копиях при одном расчёте. Пока в фактах были только
 * коллекции, копии совпадали; с появлением денег ПО ПРИЁМУ вторая копия стала бы
 * тем самым местом, куда правку не внесли. Теперь обе стороны зовут одну функцию.
 */
export function visitCloseChecklistFactsFor(
	visit: Visit,
	state: DomainState = inMemoryDomainState,
): VisitCloseChecklistFacts {
	const { imagingStudies, documents, aiRecognitionJobs, communicationTasks } =
		state;
	return {
		visit,
		imagingStudies,
		documents,
		aiRecognitionJobs,
		communicationTasks,
		clinical: buildClinicalRuleSummary(visit.patientId, state),
		billing: visitBillingChecklistFacts(visit, state),
	};
}

function normalizeFiscalReceiptDetails(
	input: CreatePaymentInput["fiscalReceipt"],
): Payment["fiscalReceipt"] {
	if (!input) return null;
	const fn = cleanNullableText(input.fn);
	const fd = cleanNullableText(input.fd);
	const fpd = cleanNullableText(input.fpd);
	const cashierName = cleanNullableText(input.cashierName);
	const receiptUrl = cleanNullableText(input.receiptUrl);
	if (!fn && !fd && !fpd && !cashierName && !receiptUrl) return null;
	const fiscalReceipt = {
		fn,
		fd,
		fpd,
		cashierName,
		receiptUrl,
		operationType: input.operationType ?? "income",
	};
	return fiscalReceipt;
}

function fiscalReceiptLabel(
	fiscalReceipt: Payment["fiscalReceipt"],
): string | null {
	if (!fiscalReceipt) return null;
	const parts = [
		fiscalReceipt.fn ? `ФН ${fiscalReceipt.fn}` : null,
		fiscalReceipt.fd ? `ФД ${fiscalReceipt.fd}` : null,
		fiscalReceipt.fpd ? `ФПД ${fiscalReceipt.fpd}` : null,
	].filter(Boolean);
	return parts.length ? parts.join("; ") : null;
}

function assertPaidPaymentFiscalReceiptOperation(
	input: CreatePaymentInput,
): void {
	if (input.fiscalReceipt?.operationType === "income_return") {
		throw new Error(
			"Возвратный фискальный чек нельзя записывать как новую оплату",
		);
	}
}

function _findPaymentByClientMutationId(
	clientMutationId: string | null | undefined,
): Payment | null {
	const normalizedClientMutationId = clientMutationId?.trim();
	if (!normalizedClientMutationId) return null;
	return (
		payments.find(
			(payment) => payment.clientMutationId === normalizedClientMutationId,
		) ?? null
	);
}

function _createPayment(input: CreatePaymentInput): Payment {
	const createdAt = new Date().toISOString();
	assertPaidPaymentFiscalReceiptOperation(input);
	const fiscalReceipt = normalizeFiscalReceiptDetails(input.fiscalReceipt);
	const clientMutationId = input.clientMutationId?.trim() || null;
	const effectiveMethod =
		input.method === "split" || input.method === "mixed"
			? "card"
			: normalizePaymentMethod(input.method);
	const payment: Payment = {
		id: randomUUID(),
		organizationId,
		patientId: input.patientId ?? "retail-walk-in",
		visitId: input.visitId ?? null,
		documentId: input.documentId ?? null,
		amountRub: input.amountRub,
		method: effectiveMethod,
		status: "paid",
		paidAt: createdAt,
		createdAt,
		fiscalReceiptNumber:
			input.fiscalReceiptNumber?.trim() ||
			fiscalReceiptLabel(fiscalReceipt) ||
			null,
		fiscalReceiptIssuedAt: input.fiscalReceiptIssuedAt?.trim() || null,
		fiscalReceiptUrl:
			input.fiscalReceiptUrl?.trim() ||
			fiscalReceipt?.receiptUrl?.trim() ||
			null,
		fiscalReceipt,
		clientMutationId,
		payerFullName: input.payerFullName?.trim() || null,
		payerInn: input.payerInn?.trim() || null,
		payerBirthDate: normalizeDateOnlyInput(
			input.payerBirthDate,
			"Дата рождения плательщика",
		),
		payerIdentityDocument: input.payerIdentityDocument?.trim() || null,
		payerRelationship: input.payerRelationship?.trim() || null,
		taxDeductionCode: input.taxDeductionCode ?? null,
		note: input.note ?? null,
	};
	payments.unshift(payment);
	recordAuditEvent({
		entityType: "payment",
		entityId: payment.id,
		action: "payment_recorded",
		reason: [
			`Оплата ${payment.amountRub.toLocaleString("ru-RU")} ₽ записана из рабочего экрана.`,
			clientMutationId ? `Клиентская операция ${clientMutationId}.` : null,
		]
			.filter(Boolean)
			.join(" "),
	});
	return payment;
}

