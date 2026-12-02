import type {
	TaxDeductionApplicationDeliveryChannel,
	TaxDeductionApplicationForm as TaxDeductionApplicationFormKind,
	TaxDeductionApplicationRelationship,
} from "@dental/shared";
import React, { useMemo, useState } from "react";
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
				<label>
					Заявитель / налогоплательщик
					<input
						value={taxApplicationTaxpayerFullName}
						onChange={(event) =>
							setTaxApplicationTaxpayerFullName(event.target.value)
						}
						placeholder="ФИО того, кто получит вычет"
					/>
				</label>
				<div className="document-payload-row">
					<label>
						ИНН
						<input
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
					</label>
					<label>
						Дата рождения
						<input
							type="date"
							value={taxApplicationTaxpayerBirthDate}
							onChange={(event) =>
								setTaxApplicationTaxpayerBirthDate(event.target.value)
							}
						/>
					</label>
				</div>
				<label>
					Документ заявителя
					<input
						value={taxApplicationTaxpayerIdentityDocument}
						onChange={(event) =>
							setTaxApplicationTaxpayerIdentityDocument(event.target.value)
						}
						placeholder="паспорт, серия, номер, кем и когда выдан"
					/>
				</label>
				<div className="document-payload-row">
					<label>
						Родство
						<select
							value={taxApplicationRelationship}
							onChange={(event) => {
								const nextRelationship = normalizeRelationship(
									event.target.value,
								);
								setTaxApplicationRelationship(nextRelationship);
								if (nextRelationship === "self")
									setTaxApplicationAuthorityDocument("");
							}}
						>
							{relationshipOptions.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
					<label>
						Форма
						<select
							value={taxApplicationForm}
							onChange={(event) =>
								setTaxApplicationForm(normalizeForm(event.target.value))
							}
						>
							{formOptions.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
				</div>
				<div className="document-payload-row">
					<label>
						Канал выдачи
						<select
							value={taxApplicationDeliveryChannel}
							onChange={(event) =>
								setTaxApplicationDeliveryChannel(
									normalizeDeliveryChannel(event.target.value),
								)
							}
						>
							{deliveryChannelOptions.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
					<label>
						Дата заявления
						<input
							type="datetime-local"
							value={taxApplicationRequestedAt}
							onChange={(event) =>
								setTaxApplicationRequestedAt(event.target.value)
							}
						/>
					</label>
				</div>
				<label>
					Кому сообщить о готовности
					<input
						value={taxApplicationContact}
						onChange={(event) => setTaxApplicationContact(event.target.value)}
						placeholder="телефон или другой способ связи"
					/>
				</label>
				<label>
					Полномочия представителя
					<input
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
				</label>
				<label className="document-payload-checkbox">
					<input
						checked={taxApplicationDuplicateWarningAccepted}
						type="checkbox"
						onChange={(event) =>
							setTaxApplicationDuplicateWarningAccepted(event.target.checked)
						}
					/>
					Перед выдачей будет проверен дубль по тем же расходам
				</label>
				<div style={{ marginTop: "16px" }}>
					<button
						type="button"
						className="btn-tax-deduction-calc secondary-button inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--line,#cbd5e1)] bg-[var(--paper,#ffffff)] text-[var(--ink,#0f172a)] font-medium text-xs cursor-pointer hover:border-[var(--teal,#0d9488)] transition-colors min-h-[44px] sm:min-h-[36px]"
						onClick={() => setIsCalculatorOpen(true)}
					>
						Рассчитать сумму вычета (НДФЛ)
					</button>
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
