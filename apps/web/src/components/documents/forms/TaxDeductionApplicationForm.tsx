import type {
	TaxDeductionApplicationDeliveryChannel,
	TaxDeductionApplicationForm as TaxDeductionApplicationFormKind,
	TaxDeductionApplicationRelationship,
} from "@dental/shared";
import React, { useMemo, useState } from "react";
import {
	DenteButton,
	DenteCheckbox,
	DenteDateInput,
	DenteInput,
	DenteSelect,
} from "../../ui/index.js";
import { useDocumentStore } from "../../../store/documentStore";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import { TaxDeductionCertificateModal } from "../DocumentsStudioModal";
import { taxApplicationGuidanceReview } from "../taxApplicationGuiding";
import type { DocumentSelectOption } from "./documentFormTypes";
import { useShallow } from "zustand/react/shallow";

export interface TaxDeductionApplicationFormProps {
	/** Родство заявителя и пациента. */
	relationshipOptions: readonly DocumentSelectOption<TaxDeductionApplicationRelationship>[];
	/** Форма справки: КНД 1151156 с 2024 года или старая для 2021-2023. */
	formOptions: readonly DocumentSelectOption<TaxDeductionApplicationFormKind>[];
	/** Способ выдачи готовой справки. */
	deliveryChannelOptions: readonly DocumentSelectOption<TaxDeductionApplicationDeliveryChannel>[];
	normalizeRelationship: (value: string) => TaxDeductionApplicationRelationship;
	normalizeForm: (value: string) => TaxDeductionApplicationFormKind;
	normalizeDeliveryChannel: (
		value: string,
	) => TaxDeductionApplicationDeliveryChannel;
	patientId?: string | undefined;
	patientName?: string | undefined;
	patientBirthDate?: string | undefined;
	patientInn?: string | undefined;
	doctorName?: string | undefined;
}

/**
 * Заявление на налоговую справку.
 *
 * ЭТОТ ФАЙЛ БЫЛ МЁРТВЫМ: компонент не импортировал никто, а экран рисовал ту же
 * форму копией внутри DocumentsView.tsx (строки 2263-2374 до этого коммита).
 * Две копии одной формы означали, что правка в одной из них не доходила до
 * пациента вовсе. Теперь копия в DocumentsView.tsx удалена, а сюда вернулись
 * настоящие типы вместо `any` и общая оболочка карточки.
 *
 * Сверху карточки — перечень невыполненных условий. Разбор и три ловушки, которые
 * по виду экрана угадать нельзя (ИНН обязателен не всегда, полномочия
 * представителя становятся обязательными по родству, контакт обязателен без
 * подсказки), записаны в taxApplicationGuiding.ts.
 */
export function TaxDeductionApplicationForm({
	deliveryChannelOptions,
	formOptions,
	normalizeDeliveryChannel,
	normalizeForm,
	normalizeRelationship,
	relationshipOptions,
	patientId,
	patientName,
	patientBirthDate,
	patientInn,
	doctorName,
}: TaxDeductionApplicationFormProps) {
		const {
			taxApplicationAuthorityDocument,
			setTaxApplicationAuthorityDocument,
			taxApplicationContact,
			setTaxApplicationContact,
			taxApplicationDeliveryChannel,
			setTaxApplicationDeliveryChannel,
			taxApplicationDuplicateWarningAccepted,
			setTaxApplicationDuplicateWarningAccepted,
			taxApplicationForm,
			setTaxApplicationForm,
			taxApplicationRelationship,
			setTaxApplicationRelationship,
			taxApplicationRequestedAt,
			setTaxApplicationRequestedAt,
			taxApplicationTaxpayerBirthDate,
			setTaxApplicationTaxpayerBirthDate,
			taxApplicationTaxpayerFullName,
			setTaxApplicationTaxpayerFullName,
			taxApplicationTaxpayerIdentityDocument,
			setTaxApplicationTaxpayerIdentityDocument,
			taxApplicationTaxpayerInn,
			setTaxApplicationTaxpayerInn,
		} = useDocumentStore(useShallow((s) => ({ taxApplicationAuthorityDocument: s.taxApplicationAuthorityDocument, setTaxApplicationAuthorityDocument: s.setTaxApplicationAuthorityDocument, taxApplicationContact: s.taxApplicationContact, setTaxApplicationContact: s.setTaxApplicationContact, taxApplicationDeliveryChannel: s.taxApplicationDeliveryChannel, setTaxApplicationDeliveryChannel: s.setTaxApplicationDeliveryChannel, taxApplicationDuplicateWarningAccepted: s.taxApplicationDuplicateWarningAccepted, setTaxApplicationDuplicateWarningAccepted: s.setTaxApplicationDuplicateWarningAccepted, taxApplicationForm: s.taxApplicationForm, setTaxApplicationForm: s.setTaxApplicationForm, taxApplicationRelationship: s.taxApplicationRelationship, setTaxApplicationRelationship: s.setTaxApplicationRelationship, taxApplicationRequestedAt: s.taxApplicationRequestedAt, setTaxApplicationRequestedAt: s.setTaxApplicationRequestedAt, taxApplicationTaxpayerBirthDate: s.taxApplicationTaxpayerBirthDate, setTaxApplicationTaxpayerBirthDate: s.setTaxApplicationTaxpayerBirthDate, taxApplicationTaxpayerFullName: s.taxApplicationTaxpayerFullName, setTaxApplicationTaxpayerFullName: s.setTaxApplicationTaxpayerFullName, taxApplicationTaxpayerIdentityDocument: s.taxApplicationTaxpayerIdentityDocument, setTaxApplicationTaxpayerIdentityDocument: s.setTaxApplicationTaxpayerIdentityDocument, taxApplicationTaxpayerInn: s.taxApplicationTaxpayerInn, setTaxApplicationTaxpayerInn: s.setTaxApplicationTaxpayerInn })));

		const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);

		const review = useMemo(
			() =>
				taxApplicationGuidanceReview({
					taxpayerFullName: taxApplicationTaxpayerFullName,
					taxpayerInn: taxApplicationTaxpayerInn,
					taxpayerBirthDate: taxApplicationTaxpayerBirthDate,
					taxpayerIdentityDocument: taxApplicationTaxpayerIdentityDocument,
					relationship: taxApplicationRelationship,
					form: taxApplicationForm,
					authorityDocument: taxApplicationAuthorityDocument,
					contact: taxApplicationContact,
					duplicateWarningAccepted: taxApplicationDuplicateWarningAccepted,
				}),
			[
				taxApplicationTaxpayerFullName,
				taxApplicationTaxpayerInn,
				taxApplicationTaxpayerBirthDate,
				taxApplicationTaxpayerIdentityDocument,
				taxApplicationRelationship,
				taxApplicationForm,
				taxApplicationAuthorityDocument,
				taxApplicationContact,
				taxApplicationDuplicateWarningAccepted,
			],
		);

		return (
			<DocumentPayloadCard
				title="Заявление на налоговую справку"
				description="Заявитель, ИНН, документ, родство, год и способ выдачи без ручных правок в HTML."
				notice={
					review.blockers.length > 0 ? (
						<div
							className="schedule-create-missing document-tax-application-blockers"
							role="status"
							aria-live="polite"
							style={{ marginTop: "12px" }}
						>
							<strong className="block font-semibold mb-1 text-[var(--teal,#0d9488)]">
								Печать заявления и выдача справки доступны: незаполненные поля ({review.blockers.length}{" "}
								из {review.requiredCount}) заявитель может заполнить от руки на распечатанном бланке:
							</strong>
							<ul>
								{review.blockers.map((blocker) => (
									<li key={blocker.field}>
										{blocker.label} — {blocker.hint}
									</li>
								))}
							</ul>
							<small>
								Все эти поля доступны для редактирования ниже. Дату
								заявления программа поставит автоматически.
							</small>
						</div>
					) : null
				}
			>
				<DenteInput
					label="Заявитель / налогоплательщик"
					value={taxApplicationTaxpayerFullName}
					onChange={(event) =>
						setTaxApplicationTaxpayerFullName(event.target.value)
					}
					placeholder="ФИО того, кто получит вычет"
				/>
				<div className="document-payload-row">
					<DenteInput
						label="ИНН"
						inputMode="numeric"
						value={taxApplicationTaxpayerInn}
						onChange={(event) =>
							setTaxApplicationTaxpayerInn(
								event.target.value.replace(/[^\d]/g, "").slice(0, 12),
							)
						}
						placeholder={
							taxApplicationForm === "knd_1151156"
								? "12 цифр, если есть"
								: "10 или 12 цифр"
						}
					/>
					<DenteDateInput
						label="Дата рождения"
						mode="date"
						value={taxApplicationTaxpayerBirthDate}
						onChange={setTaxApplicationTaxpayerBirthDate}
					/>
				</div>
				<DenteInput
					label="Документ заявителя"
					value={taxApplicationTaxpayerIdentityDocument}
					onChange={(event) =>
						setTaxApplicationTaxpayerIdentityDocument(event.target.value)
					}
					placeholder="паспорт, серия, номер, кем и когда выдан"
				/>
				<div className="document-payload-row">
					<DenteSelect
						label="Родство"
						value={taxApplicationRelationship}
						onChange={(val) => {
							const nextRelationship = normalizeRelationship(val);
							setTaxApplicationRelationship(nextRelationship);
							if (nextRelationship === "self")
								setTaxApplicationAuthorityDocument("");
						}}
						options={relationshipOptions.map((option) => ({
							value: option.value,
							label: option.label,
						}))}
					/>
					<DenteSelect
						label="Форма"
						value={taxApplicationForm}
						onChange={(val) => setTaxApplicationForm(normalizeForm(val))}
						options={formOptions.map((option) => ({
							value: option.value,
							label: option.label,
						}))}
					/>
				</div>
				<div className="document-payload-row">
					<DenteSelect
						label="Канал выдачи"
						value={taxApplicationDeliveryChannel}
						onChange={(val) =>
							setTaxApplicationDeliveryChannel(normalizeDeliveryChannel(val))
						}
						options={deliveryChannelOptions.map((option) => ({
							value: option.value,
							label: option.label,
						}))}
					/>
					<DenteDateInput
						label="Дата заявления"
						mode="datetime-local"
						value={taxApplicationRequestedAt}
						onChange={setTaxApplicationRequestedAt}
					/>
				</div>
				<DenteInput
					label="Кому сообщить о готовности"
					value={taxApplicationContact}
					onChange={(event) => setTaxApplicationContact(event.target.value)}
					placeholder="телефон или другой способ связи"
				/>
				<DenteInput
					label="Полномочия представителя"
					value={taxApplicationAuthorityDocument}
					onChange={(event) =>
						setTaxApplicationAuthorityDocument(event.target.value)
					}
					placeholder={
						taxApplicationRelationship === "self"
							? "не требуется: заявитель — сам пациент"
							: "обязательно: доверенность, свидетельство о рождении или о браке"
					}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={taxApplicationDuplicateWarningAccepted}
					onCheckedChange={setTaxApplicationDuplicateWarningAccepted}
					label="Перед выдачей будет проверен дубль по тем же расходам"
				/>
				<div className="mt-4">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="btn-tax-deduction-calc"
						onClick={() => setIsCalculatorOpen(true)}
					>
						Рассчитать сумму вычета (НДФЛ)
					</DenteButton>
				</div>
				{isCalculatorOpen && (
					<TaxDeductionCertificateModal
						isOpen={true}
						onClose={() => setIsCalculatorOpen(false)}
						patientId={patientId}
						patientName={patientName}
						patientBirthDate={patientBirthDate}
						patientInn={patientInn}
						doctorName={doctorName}
						payerFullName={taxApplicationTaxpayerFullName || undefined}
						payerInn={taxApplicationTaxpayerInn || undefined}
						payerBirthDate={taxApplicationTaxpayerBirthDate || undefined}
						payerPassport={taxApplicationTaxpayerIdentityDocument || undefined}
					/>
				)}
			</DocumentPayloadCard>
		);
}
