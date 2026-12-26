import type { Patient, Payment } from "@dental/shared";
import { Edit3 } from "lucide-react";
import React from "react";
import {
	money,
	normalizedPaymentRefundCorrectionAction,
	normalizedPaymentRefundCorrectionMethod,
} from "../../../AppHelpers";
import { paymentFiscalReceiptLabelForUi } from "../../../workspaceUiLabels";
import { useDocumentStore } from "../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteInput, DenteSelect, DenteTextarea } from "../../ui/index.js";

export interface PaymentRefundCorrectionRequestFormProps {
	activePatient?: Patient | null | undefined;
	eligiblePayments?: Payment[] | undefined;
	selectedRefundCorrectionPayment?: Payment | null | undefined;
	onSelectOriginalPayment?: ((paymentId: string) => void) | undefined;
	paymentPayerFullName?: string | undefined;
	paymentPayerIdentityDocument?: string | undefined;
	paymentFiscalReceiptNumber?: string | undefined;
}

export const PaymentRefundCorrectionRequestForm: React.FC<
	PaymentRefundCorrectionRequestFormProps
> = ({
	activePatient,
	eligiblePayments,
	selectedRefundCorrectionPayment,
	onSelectOriginalPayment,
	paymentPayerFullName,
	paymentPayerIdentityDocument,
	paymentFiscalReceiptNumber,
}) => {
	const {
		refundAccountantDecision,
		refundAction,
		refundAmountRub,
		refundBankDetails,
		refundCorrectionFiscalReceiptNumber,
		refundMethod,
		refundOriginalFiscalReceiptNumber,
		refundReason,
		refundRecipientFullName,
		refundRecipientIdentityDocument,
		refundSelectedPaymentId,
		setRefundAccountantDecision,
		setRefundAction,
		setRefundAmountRub,
		setRefundBankDetails,
		setRefundCorrectionFiscalReceiptNumber,
		setRefundMethod,
		setRefundOriginalFiscalReceiptNumber,
		setRefundReason,
		setRefundRecipientFullName,
		setRefundRecipientIdentityDocument,
	} = useDocumentStore(useShallow((s) => ({ refundAccountantDecision: s.refundAccountantDecision, refundAction: s.refundAction, refundAmountRub: s.refundAmountRub, refundBankDetails: s.refundBankDetails, refundCorrectionFiscalReceiptNumber: s.refundCorrectionFiscalReceiptNumber, refundMethod: s.refundMethod, refundOriginalFiscalReceiptNumber: s.refundOriginalFiscalReceiptNumber, refundReason: s.refundReason, refundRecipientFullName: s.refundRecipientFullName, refundRecipientIdentityDocument: s.refundRecipientIdentityDocument, refundSelectedPaymentId: s.refundSelectedPaymentId, setRefundAccountantDecision: s.setRefundAccountantDecision, setRefundAction: s.setRefundAction, setRefundAmountRub: s.setRefundAmountRub, setRefundBankDetails: s.setRefundBankDetails, setRefundCorrectionFiscalReceiptNumber: s.setRefundCorrectionFiscalReceiptNumber, setRefundMethod: s.setRefundMethod, setRefundOriginalFiscalReceiptNumber: s.setRefundOriginalFiscalReceiptNumber, setRefundReason: s.setRefundReason, setRefundRecipientFullName: s.setRefundRecipientFullName, setRefundRecipientIdentityDocument: s.setRefundRecipientIdentityDocument })));

	return (
		<article className="document-payload-card">
			<div>
				<h3>Возврат или коррекция</h3>
				<p>
					Сумма, действие, чек, получатель и решение ответственного.
				</p>
			</div>
			<details className="document-manual-override">
				<summary
					style={{
						cursor: "pointer",
						fontWeight: 600,
						color: "var(--primary-text)",
						userSelect: "none",
					}}
				>
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: "6px",
						}}
					>
						<Edit3 size={13} aria-hidden="true" />
						Ручная корректировка полей (развернуть)
					</span>
				</summary>
				<div
					className="document-payload-collapsed-content"
					style={{
						marginTop: "16px",
						display: "flex",
						flexDirection: "column",
						gap: "16px",
					}}
				>
					<DenteSelect
						label="Действие"
						options={[
							{ value: "full_refund", label: "Полный возврат" },
							{ value: "partial_refund", label: "Частичный возврат" },
							{ value: "payment_transfer", label: "Перенос оплаты" },
							{ value: "receipt_correction", label: "Коррекция чека" },
							{ value: "payer_details_correction", label: "Коррекция данных плательщика" },
						]}
						value={refundAction}
						onChange={(value) => setRefundAction(normalizedPaymentRefundCorrectionAction(value))}
					/>
					<div className="flex flex-col gap-1">
						<DenteSelect
							label="Исходный платеж"
							options={[
								{ value: "", label: "Выберите оплату с фискальным чеком" },
								...(eligiblePayments ?? []).map((payment) => ({
									value: payment.id,
									label: `${money(payment.amountRub)} · ${paymentFiscalReceiptLabelForUi(payment)} · ${
										payment.fiscalReceiptIssuedAt ||
										payment.paidAt ||
										"дата не указана"
									}`,
								})),
							]}
							value={refundSelectedPaymentId}
							onChange={(value) => onSelectOriginalPayment?.(value)}
						/>
						{selectedRefundCorrectionPayment ? (
							<small>
								К возврату доступно не больше{" "}
								{money(selectedRefundCorrectionPayment.amountRub)} по
								выбранному исходному платежу.
							</small>
						) : null}
					</div>
					<DenteInput
						label="Сумма"
						inputMode="numeric"
						value={refundAmountRub}
						onChange={(event) => setRefundAmountRub(event.target.value)}
					/>
					<DenteTextarea
						label="Основание"
						value={refundReason}
						onChange={(event) => setRefundReason(event.target.value)}
						rows={2}
					/>
					<DenteSelect
						label="Способ"
						options={[
							{ value: "cash", label: "Наличные" },
							{ value: "card", label: "Карта" },
							{ value: "bank_transfer", label: "Банковский перевод" },
							{ value: "internal_offset", label: "Внутренний взаимозачет" },
							{ value: "no_money_movement", label: "Без движения денег" },
						]}
						value={refundMethod}
						onChange={(value) => setRefundMethod(normalizedPaymentRefundCorrectionMethod(value))}
					/>
					<DenteInput
						label="Получатель"
						value={refundRecipientFullName}
						onChange={(event) => setRefundRecipientFullName(event.target.value)}
						placeholder={
							paymentPayerFullName ||
							activePatient?.fullName ||
							"фамилия, имя и отчество получателя"
						}
					/>
					<DenteInput
						label="Документ получателя"
						value={refundRecipientIdentityDocument}
						onChange={(event) => setRefundRecipientIdentityDocument(event.target.value)}
						placeholder={
							paymentPayerIdentityDocument ||
							activePatient?.administrativeProfile?.identityDocument ||
							"паспорт"
						}
					/>
					<DenteTextarea
						label="Банковские реквизиты"
						value={refundBankDetails}
						onChange={(event) => setRefundBankDetails(event.target.value)}
						rows={2}
					/>
					<DenteInput
						label="Исходный фискальный чек"
						value={refundOriginalFiscalReceiptNumber}
						onChange={(event) => setRefundOriginalFiscalReceiptNumber(event.target.value)}
						placeholder={
							paymentFiscalReceiptNumber ||
							"номер чека или данные фискального чека"
						}
					/>
					<DenteInput
						label="Корректирующий чек"
						value={refundCorrectionFiscalReceiptNumber}
						onChange={(event) => setRefundCorrectionFiscalReceiptNumber(event.target.value)}
					/>
					<DenteTextarea
						label="Решение ответственного"
						value={refundAccountantDecision}
						onChange={(event) => setRefundAccountantDecision(event.target.value)}
						rows={2}
					/>
				</div>
			</details>
		</article>
	);
};
