/**
 * apps/web/src/components/billing/invoices/QuickCreateFormFields.tsx
 *
 * Form inputs for QuickCreateInvoiceModal.
 * Strictly <= 120 lines per Mandate 8b.
 */

import React, { useEffect, useState } from "react";
import { parseNonNegativeRublesDraft } from "../../../utils/strictNumberParsing.js";
import { DenteInput } from "../../ui";

interface QuickCreateFormFieldsProps {
	readonly newPatientName: string;
	readonly setNewPatientName: (v: string) => void;
	readonly newServiceName: string;
	readonly setNewServiceName: (v: string) => void;
	readonly newServicePriceRub: number;
	readonly setNewServicePriceRub: (v: number) => void;
	readonly newIsWarranty100: boolean;
	readonly currentDoctorName: string;
}

export const QuickCreateFormFields: React.FC<QuickCreateFormFieldsProps> = ({
	newPatientName,
	setNewPatientName,
	newServiceName,
	setNewServiceName,
	newServicePriceRub,
	setNewServicePriceRub,
	newIsWarranty100,
	currentDoctorName,
}) => {
	const [priceDraft, setPriceDraft] = useState<string>(() => String(newServicePriceRub));
	const [priceError, setPriceError] = useState<string | undefined>(undefined);

	useEffect(() => {
		const parsedCurrent = parseNonNegativeRublesDraft(priceDraft);
		if (parsedCurrent.kind === "valid" && parsedCurrent.rubles === newServicePriceRub) return;
		if (parsedCurrent.kind === "empty" && newServicePriceRub === 0) return;
		setPriceDraft(String(newServicePriceRub));
		setPriceError(undefined);
	}, [newServicePriceRub]);

	const handlePriceChange = (rawValue: string) => {
		setPriceDraft(rawValue);
		const parsed = parseNonNegativeRublesDraft(rawValue);
		if (parsed.kind === "empty") {
			setPriceError(undefined);
			setNewServicePriceRub(0);
			return;
		}
		if (parsed.kind === "valid") {
			setPriceError(undefined);
			setNewServicePriceRub(parsed.rubles);
			return;
		}
		setPriceError("Введите сумму цифрами, например 5 000");
	};

	return (
		<div className="space-y-4">
			<div className="space-y-1.5">
				<label htmlFor="input-new-invoice-patient" className="text-xs font-semibold text-[var(--muted,#64748b)]">
					ФИО Пациента <span className="text-red-500">*</span>
				</label>
				<DenteInput
					id="input-new-invoice-patient"
					type="text"
					required
					value={newPatientName}
					onChange={(e) => setNewPatientName(e.target.value)}
					placeholder="ФИО пациента"
					data-testid="input-new-invoice-patient"
					containerClassName="min-w-0"
				/>
			</div>

			<div className="space-y-1.5">
				<label htmlFor="input-new-invoice-service" className="text-xs font-semibold text-[var(--muted,#64748b)]">
					Наименование услуги
				</label>
				<DenteInput
					id="input-new-invoice-service"
					type="text"
					value={newServiceName}
					onChange={(e) => setNewServiceName(e.target.value)}
					placeholder="Стоматологический прием и лечение"
					data-testid="input-new-invoice-service"
					containerClassName="min-w-0"
				/>
			</div>

			<div className="grid grid-cols-2 gap-3">
				<div className="space-y-1.5">
					<label htmlFor="input-new-invoice-price" className="text-xs font-semibold text-[var(--muted,#64748b)]">
						Сумма к оплате, ₽
					</label>
					<DenteInput
						id="input-new-invoice-price"
						type="text"
						inputMode="decimal"
						disabled={newIsWarranty100}
						value={newIsWarranty100 ? "0" : priceDraft}
						error={newIsWarranty100 ? undefined : priceError}
						onChange={(e) => handlePriceChange(e.target.value)}
						data-testid="input-new-invoice-price"
						className="font-mono font-bold"
						containerClassName="min-w-0"
					/>
				</div>

				<div className="space-y-1.5">
					<label htmlFor="input-new-invoice-doctor" className="text-xs font-semibold text-[var(--muted,#64748b)]">
						Лечащий врач
					</label>
					<DenteInput
						id="input-new-invoice-doctor"
						type="text"
						readOnly
						value={currentDoctorName}
						containerClassName="min-w-0"
					/>
				</div>
			</div>
		</div>
	);
};
