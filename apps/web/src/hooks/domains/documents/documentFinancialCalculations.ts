import {
	kopecksDiv,
	kopecksMul,
	kopecksSub,
	kopecksToRubles,
	rublesToKopecks,
	sumKopecks,
	type Kopecks,
	type Dashboard,
	type GeneratedDocument,
	type Patient,
	type Payment,
	type StaffMember,
	type TreatmentPlanItem,
} from "@dental/shared";
import { installmentPaymentStatusAliases } from "../../../AppConstants";
import { dateInputValuePlusDays } from "../../../AppHelpers";
import { normalizeRubAmountInput } from "../../../rubAmountInput";
import type { DocumentState } from "../../../store/documentStore";
import {
	compactDocumentText,
	documentTextLines,
} from "../../../utils/documentPayloadUtils";

export interface DocumentFinancialCalculationsParams {
	activeTreatmentPlanItems: TreatmentPlanItem[];
	dashboard: Dashboard | null;
	activePayments: Payment[];
	documentState: DocumentState;
	documentPatient: Patient | null;
	activeDoctor: StaffMember | null;
	selectedPaymentReceiptPayments: Payment[];
	activeUsableDocuments: GeneratedDocument[];
	treatmentAcceptancePlannedTotalRub: () => number;
}

export function createDocumentFinancialCalculations({
	activeTreatmentPlanItems,
	dashboard,
	activePayments,
	documentState,
	documentPatient,
	activeDoctor,
	selectedPaymentReceiptPayments,
	activeUsableDocuments,
	treatmentAcceptancePlannedTotalRub,
}: DocumentFinancialCalculationsParams) {
	function activePaidPaymentsForVisit(): Payment[] {
		return activePayments.filter(
			(payment) =>
				payment.status === "paid" &&
				(!dashboard?.activeVisit?.id ||
					payment.visitId === dashboard?.activeVisit?.id),
		);
	}

	function manualRubAmount(value: string): number {
		const withoutCurrency = value.replace(/₽|руб\.?/gi, "");
		return normalizeRubAmountInput(withoutCurrency) ?? 0;
	}

	/** Рубли *Rub-полей → целые копейки; неконечные значения — 0 (rublesToKopecks бросает). */
	function kopecksFromRubAmount(value: number): Kopecks {
		return rublesToKopecks(Number.isFinite(value) ? value : 0);
	}

	/** Сумма оплат за визит в целых копейках; обратно в рубли — только на границе результата. */
	function paidPaymentsKopecksTotal(): Kopecks {
		return sumKopecks(
			activePaidPaymentsForVisit().map((payment) =>
				kopecksFromRubAmount(payment.amountRub),
			),
		);
	}

	function _paidContractTotalRubValue(): number {
		const manual = manualRubAmount(documentState.paidContractTotalRub);
		return manual > 0 ? manual : treatmentAcceptancePlannedTotalRub();
	}

	function completedActPaidRubValue(): number {
		const manual = manualRubAmount(documentState.completedActPaidRub);
		if (manual > 0) return manual;
		return kopecksToRubles(paidPaymentsKopecksTotal());
	}

	function _completedActFiscalReceiptLines(): string[] {
		const manual = documentTextLines(documentState.completedActFiscalReceipts);
		if (manual.length) return manual;
		return activePaidPaymentsForVisit()
			.map((payment) => payment.fiscalReceiptNumber?.trim())
			.filter((value): value is string => Boolean(value));
	}

	function plannedServiceLinesForFinancialPayload() {
		return activeTreatmentPlanItems
			.filter((item) => item.status !== "cancelled")
			.filter(
				(item) =>
					!dashboard?.activeVisit?.id ||
					item.visitId === dashboard?.activeVisit?.id,
			)
			.map((item) => {
				const service = dashboard?.serviceCatalog?.find(
					(catalogItem) => catalogItem.id === item.serviceId,
				);
				// ROT-030: строка считается в целых копейках; totalRub в payload — только совместимый вывод.
				const safeRub = (value: number): number => (Number.isFinite(value) ? value : 0);
				const grossKopecks = kopecksMul(
					rublesToKopecks(safeRub(item.unitPriceRub)),
					safeRub(item.quantity),
				);
				const discountKopecks = rublesToKopecks(safeRub(item.discountRub));
				const totalRub = kopecksToRubles(
					grossKopecks > discountKopecks
						? kopecksSub(grossKopecks, discountKopecks)
						: rublesToKopecks(0),
				);
				return {
					serviceName: service?.title ?? item.serviceId,
					toothOrArea: item.toothCode ? `зуб ${item.toothCode}` : null,
					quantity: item.quantity,
					unitPriceRub: item.unitPriceRub,
					discountRub: item.discountRub,
					totalRub,
				};
			});
	}

	function _treatmentEstimatePatientOrPayerFullNameValue(): string {
		return (
			documentState.treatmentEstimatePatientOrPayerFullName.trim() ||
			documentPatient?.fullName ||
			""
		);
	}

	function _treatmentEstimateTreatmentBasisValue(): string {
		return (
			documentState.treatmentEstimateTreatmentBasis.trim() ||
			compactDocumentText(
				dashboard?.activeVisit?.diagnosis,
				dashboard?.activeVisit?.complaint,
				dashboard?.activeVisit?.treatmentPlan,
			) ||
			"плановое стоматологическое лечение по результатам осмотра"
		);
	}

	function paymentInvoiceTotalRubValue(): number {
		const linesTotalRub = kopecksToRubles(
			sumKopecks(
				plannedServiceLinesForFinancialPayload().map((line) =>
					kopecksFromRubAmount(line.totalRub),
				),
			),
		);
		return linesTotalRub || treatmentAcceptancePlannedTotalRub();
	}

	function _treatmentEstimateTotalRubValue(): number {
		const manual = manualRubAmount(documentState.treatmentEstimateTotalRub);
		return manual > 0 ? manual : paymentInvoiceTotalRubValue();
	}

	function firstPaymentReceiptPayment() {
		return selectedPaymentReceiptPayments[0] ?? null;
	}

	function _paymentReceiptPayerFullNameValue(): string {
		return (
			documentState.paymentReceiptPayerFullName.trim() ||
			firstPaymentReceiptPayment()?.payerFullName?.trim() ||
			""
		);
	}

	function _paymentReceiptPayerBirthDateValue(): string {
		return (
			documentState.paymentReceiptPayerBirthDate.trim() ||
			firstPaymentReceiptPayment()?.payerBirthDate?.trim() ||
			""
		);
	}

	function _paymentReceiptPayerInnValue(): string {
		return (
			documentState.paymentReceiptPayerInn.trim() ||
			firstPaymentReceiptPayment()?.payerInn?.trim() ||
			""
		);
	}

	function _paymentReceiptPayerIdentityDocumentValue(): string {
		return (
			documentState.paymentReceiptPayerIdentityDocument.trim() ||
			firstPaymentReceiptPayment()?.payerIdentityDocument?.trim() ||
			""
		);
	}

	function _paymentReceiptPayerRelationshipValue(): string {
		return (
			documentState.paymentReceiptPayerRelationship.trim() ||
			firstPaymentReceiptPayment()?.payerRelationship?.trim() ||
			"пациент"
		);
	}

	function _paymentReceiptIssuedByValue(): string {
		return (
			documentState.paymentReceiptIssuedBy.trim() ||
			activeDoctor?.fullName ||
			"Администратор клиники"
		);
	}

	function _paymentReceiptFiscalReceiptLines(): string[] {
		return selectedPaymentReceiptPayments
			.map((payment) => payment.fiscalReceiptNumber?.trim())
			.filter((value): value is string => Boolean(value));
	}

	function installmentScheduleTotalRubValue(): number {
		const manual = manualRubAmount(documentState.installmentScheduleTotalRub);
		return manual > 0 ? manual : treatmentAcceptancePlannedTotalRub();
	}

	function installmentSchedulePrepaidRubValue(): number {
		const manual = manualRubAmount(documentState.installmentSchedulePrepaidRub);
		if (manual > 0) return manual;
		return kopecksToRubles(paidPaymentsKopecksTotal());
	}

	function installmentScheduleRemainingRubValue(): number {
		const totalKopecks = kopecksFromRubAmount(installmentScheduleTotalRubValue());
		const prepaidKopecks = kopecksFromRubAmount(
			installmentSchedulePrepaidRubValue(),
		);
		return kopecksToRubles(
			totalKopecks > prepaidKopecks
				? kopecksSub(totalKopecks, prepaidKopecks)
				: rublesToKopecks(0),
		);
	}

	function _installmentScheduleInstallmentRows() {
		const rows = documentTextLines(
			documentState.installmentScheduleRows,
		).map((line, index) => {
			const [label, dueDate, amount, status] = line
				.split("|")
				.map((part) => part.trim());
			const parsedAmount = amount
				? Number(amount.replace(/[^\d]/g, ""))
				: Number.NaN;
			const parsedStatus =
				installmentPaymentStatusAliases[
					status?.toLocaleLowerCase("ru-RU").replaceAll("ё", "е") ?? ""
				] ?? "planned";
			return {
				label: label || `Платеж ${index + 1}`,
				dueDate: dueDate || dateInputValuePlusDays(index === 0 ? 7 : 21),
				amountRub:
					Number.isFinite(parsedAmount) && parsedAmount > 0
						? parsedAmount
						: 0,
				status: parsedStatus,
			};
		});
		if (rows.some((row) => row.amountRub > 0))
			return rows.filter((row) => row.amountRub > 0);
		const remainingKopecks = kopecksFromRubAmount(
			installmentScheduleRemainingRubValue(),
		);
		if (remainingKopecks <= 0) return [];
		// Сплит в копейках: первая часть — половина с округлением вверх до копейки (kopecksDiv).
		const firstPartKopecks = kopecksDiv(remainingKopecks, 2);
		const secondPartKopecks = kopecksSub(remainingKopecks, firstPartKopecks);
		return [
			{
				label: "Первый платеж",
				dueDate: dateInputValuePlusDays(7),
				amountRub: kopecksToRubles(firstPartKopecks),
				status: "planned" as const,
			},
			...(secondPartKopecks > 0
				? [
						{
							label: "Финальный платеж",
							dueDate: dateInputValuePlusDays(21),
							amountRub: kopecksToRubles(secondPartKopecks),
							status: "planned" as const,
						},
					]
				: []),
		];
	}

	function _installmentScheduleBaseDocumentTitleValue(): string {
		return (
			documentState.installmentScheduleBaseDocumentTitle.trim() ||
			activeUsableDocuments?.find(
				(document) => document.kind === "paid_medical_services_contract",
			)?.title ||
			"договор или план лечения клиники"
		);
	}

	return {
		activePaidPaymentsForVisit,
		manualRubAmount,
		_paidContractTotalRubValue,
		completedActPaidRubValue,
		_completedActFiscalReceiptLines,
		plannedServiceLinesForFinancialPayload,
		_treatmentEstimatePatientOrPayerFullNameValue,
		_treatmentEstimateTreatmentBasisValue,
		paymentInvoiceTotalRubValue,
		_treatmentEstimateTotalRubValue,
		firstPaymentReceiptPayment,
		_paymentReceiptPayerFullNameValue,
		_paymentReceiptPayerBirthDateValue,
		_paymentReceiptPayerInnValue,
		_paymentReceiptPayerIdentityDocumentValue,
		_paymentReceiptPayerRelationshipValue,
		_paymentReceiptIssuedByValue,
		_paymentReceiptFiscalReceiptLines,
		installmentScheduleTotalRubValue,
		installmentSchedulePrepaidRubValue,
		installmentScheduleRemainingRubValue,
		_installmentScheduleInstallmentRows,
		_installmentScheduleBaseDocumentTitleValue,
	};
}
