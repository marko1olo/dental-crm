import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { useDocumentStore } from "../../../store/documentStore";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import { DenteCheckbox, DenteInput, DenteTextarea } from "../../ui/index.js";

export interface PaymentInvoiceDocumentFormProps {
	documentPatientFullName?: string | null | undefined;
	documentPatientPhone?: string | null | undefined;
	documentPatientEmail?: string | null | undefined;
	clinicBankDetails?: string | null | undefined;
	totalRubFormatted?: string | null | undefined;
	serviceLinesCount?: number | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

/**
 * Форма счета на оплату:
 * плательщик, назначение, банковские реквизиты, QR.
 */
export const PaymentInvoiceDocumentForm = React.memo(
	function PaymentInvoiceDocumentForm({
		documentPatientFullName,
		documentPatientPhone,
		documentPatientEmail,
		clinicBankDetails,
		totalRubFormatted,
		serviceLinesCount = 0,
		currencyCode,
		locale,
	}: PaymentInvoiceDocumentFormProps) {
		const clinicLocale = useClinicLocale();
		const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
		const effectiveLocale =
			locale ??
			(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
				? undefined
				: clinicLocale.staffUiLocale);
		const resolvedTotalFormatted =
			totalRubFormatted ??
			formatMinorDisplayMoney(0n, {
				currencyCode: effectiveCurrency,
				...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
				...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
			});
		const paymentInvoiceNumber = useDocumentStore(
			(state) => state.paymentInvoiceNumber,
		);
		const setPaymentInvoiceNumber = useDocumentStore(
			(state) => state.setPaymentInvoiceNumber,
		);
		const paymentInvoiceDate = useDocumentStore(
			(state) => state.paymentInvoiceDate,
		);
		const setPaymentInvoiceDate = useDocumentStore(
			(state) => state.setPaymentInvoiceDate,
		);
		const paymentInvoicePayerFullName = useDocumentStore(
			(state) => state.paymentInvoicePayerFullName,
		);
		const setPaymentInvoicePayerFullName = useDocumentStore(
			(state) => state.setPaymentInvoicePayerFullName,
		);
		const paymentInvoiceDueDate = useDocumentStore(
			(state) => state.paymentInvoiceDueDate,
		);
		const setPaymentInvoiceDueDate = useDocumentStore(
			(state) => state.setPaymentInvoiceDueDate,
		);
		const paymentInvoicePayerPhone = useDocumentStore(
			(state) => state.paymentInvoicePayerPhone,
		);
		const setPaymentInvoicePayerPhone = useDocumentStore(
			(state) => state.setPaymentInvoicePayerPhone,
		);
		const paymentInvoicePayerEmail = useDocumentStore(
			(state) => state.paymentInvoicePayerEmail,
		);
		const setPaymentInvoicePayerEmail = useDocumentStore(
			(state) => state.setPaymentInvoicePayerEmail,
		);
		const paymentInvoicePurpose = useDocumentStore(
			(state) => state.paymentInvoicePurpose,
		);
		const setPaymentInvoicePurpose = useDocumentStore(
			(state) => state.setPaymentInvoicePurpose,
		);
		const paymentInvoicePaymentTerms = useDocumentStore(
			(state) => state.paymentInvoicePaymentTerms,
		);
		const setPaymentInvoicePaymentTerms = useDocumentStore(
			(state) => state.setPaymentInvoicePaymentTerms,
		);
		const paymentInvoiceBankDetails = useDocumentStore(
			(state) => state.paymentInvoiceBankDetails,
		);
		const setPaymentInvoiceBankDetails = useDocumentStore(
			(state) => state.setPaymentInvoiceBankDetails,
		);
		const paymentInvoiceQrPayload = useDocumentStore(
			(state) => state.paymentInvoiceQrPayload,
		);
		const setPaymentInvoiceQrPayload = useDocumentStore(
			(state) => state.setPaymentInvoiceQrPayload,
		);
		const paymentInvoiceCashlessAllowed = useDocumentStore(
			(state) => state.paymentInvoiceCashlessAllowed,
		);
		const setPaymentInvoiceCashlessAllowed = useDocumentStore(
			(state) => state.setPaymentInvoiceCashlessAllowed,
		);
		const paymentInvoiceCashDeskAllowed = useDocumentStore(
			(state) => state.paymentInvoiceCashDeskAllowed,
		);
		const setPaymentInvoiceCashDeskAllowed = useDocumentStore(
			(state) => state.setPaymentInvoiceCashDeskAllowed,
		);
		const paymentInvoiceRequisitesVerified = useDocumentStore(
			(state) => state.paymentInvoiceRequisitesVerified,
		);
		const setPaymentInvoiceRequisitesVerified = useDocumentStore(
			(state) => state.setPaymentInvoiceRequisitesVerified,
		);
		const paymentInvoiceServiceScopeConfirmed = useDocumentStore(
			(state) => state.paymentInvoiceServiceScopeConfirmed,
		);
		const setPaymentInvoiceServiceScopeConfirmed = useDocumentStore(
			(state) => state.setPaymentInvoiceServiceScopeConfirmed,
		);
		const paymentInvoiceFiscalNoticeConfirmed = useDocumentStore(
			(state) => state.paymentInvoiceFiscalNoticeConfirmed,
		);
		const setPaymentInvoiceFiscalNoticeConfirmed = useDocumentStore(
			(state) => state.setPaymentInvoiceFiscalNoticeConfirmed,
		);

		return (
			<DocumentPayloadCard
				title="Счет на оплату"
				description="Реквизиты, плательщик, срок оплаты и состав услуг. Счет не заменяет кассовый чек."
			>
				<div className="document-payload-row">
					<DenteInput
						label="Номер счета"
						value={paymentInvoiceNumber}
						onChange={(event) => setPaymentInvoiceNumber(event.target.value)}
						placeholder="например: СЧ-2026-001"
					/>
					<DenteInput
						label="Дата счета"
						value={paymentInvoiceDate}
						onChange={(event) => setPaymentInvoiceDate(event.target.value)}
					/>
				</div>
				<div className="document-payload-row">
					<DenteInput
						label="Плательщик"
						value={paymentInvoicePayerFullName}
						onChange={(event) => setPaymentInvoicePayerFullName(event.target.value)}
						placeholder={documentPatientFullName ?? "ФИО плательщика"}
					/>
					<DenteInput
						label="Срок оплаты"
						value={paymentInvoiceDueDate}
						onChange={(event) => setPaymentInvoiceDueDate(event.target.value)}
						placeholder="например: до 25.05.2026"
					/>
				</div>
				<div className="document-payload-row">
					<DenteInput
						label="Телефон плательщика"
						value={paymentInvoicePayerPhone}
						onChange={(event) => setPaymentInvoicePayerPhone(event.target.value)}
						placeholder={documentPatientPhone ?? "необязательно"}
					/>
					<DenteInput
						label="Email плательщика"
						value={paymentInvoicePayerEmail}
						onChange={(event) => setPaymentInvoicePayerEmail(event.target.value)}
						placeholder={documentPatientEmail ?? "необязательно"}
					/>
				</div>
				<DenteTextarea
					label="Назначение платежа"
					value={paymentInvoicePurpose}
					onChange={(event) => setPaymentInvoicePurpose(event.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Условия оплаты"
					value={paymentInvoicePaymentTerms}
					onChange={(event) => setPaymentInvoicePaymentTerms(event.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Реквизиты клиники"
					value={paymentInvoiceBankDetails}
					onChange={(event) => setPaymentInvoiceBankDetails(event.target.value)}
					placeholder={
						clinicBankDetails ??
						"расчетный счет, банк, БИК, корр. счет"
					}
					rows={3}
				/>
				<DenteTextarea
					label="QR/платежная строка"
					value={paymentInvoiceQrPayload}
					onChange={(event) => setPaymentInvoiceQrPayload(event.target.value)}
					placeholder="ссылка на оплату или данные СБП (необязательно)"
					rows={2}
				/>
				<p className="small">
					Сумма из плана лечения: {resolvedTotalFormatted}. Строк услуг:{" "}
					{serviceLinesCount}.
				</p>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={paymentInvoiceCashlessAllowed}
					label="Безналичная оплата разрешена"
					onCheckedChange={(checked) => setPaymentInvoiceCashlessAllowed(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={paymentInvoiceCashDeskAllowed}
					label="Оплата в кассе разрешена"
					onCheckedChange={(checked) => setPaymentInvoiceCashDeskAllowed(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={paymentInvoiceRequisitesVerified}
					label="Реквизиты клиники проверены"
					onCheckedChange={(checked) => setPaymentInvoiceRequisitesVerified(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={paymentInvoiceServiceScopeConfirmed}
					label="Состав услуг соответствует плану или договору"
					onCheckedChange={(checked) => setPaymentInvoiceServiceScopeConfirmed(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={paymentInvoiceFiscalNoticeConfirmed}
					label="Плательщик предупрежден: счет не является кассовым чеком"
					onCheckedChange={(checked) => setPaymentInvoiceFiscalNoticeConfirmed(checked)}
				/>
			</DocumentPayloadCard>
		);
	},
);

PaymentInvoiceDocumentForm.displayName = "PaymentInvoiceDocumentForm";
