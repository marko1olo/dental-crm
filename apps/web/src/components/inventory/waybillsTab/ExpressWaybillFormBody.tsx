import type React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney.js";
import { getCanonicalDentalSuppliers } from "../acceptanceWaybillsEngine.js";
import { DenteDateInput, DenteInput, DenteSelect } from "../../ui/index.js";

export interface ExpressWaybillFormBodyProps {
	readonly supplierId: string;
	readonly waybillNum: string;
	readonly receiptDate: string;
	readonly amountRub: string;
	readonly amountError?: string | null | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly onSupplierIdChange: (id: string) => void;
	readonly onWaybillNumChange: (num: string) => void;
	readonly onReceiptDateChange: (date: string) => void;
	readonly onAmountRubChange: (amount: string) => void;
}

export const ExpressWaybillFormBody: React.FC<ExpressWaybillFormBodyProps> = ({
	supplierId,
	waybillNum,
	receiptDate,
	amountRub,
	amountError,
	currencyCode,
	onSupplierIdChange,
	onWaybillNumChange,
	onReceiptDateChange,
	onAmountRubChange,
}) => {
	const clinicLocale = useClinicLocale();
	const currencyMeta = getCurrencyInputMeta(currencyCode ?? clinicLocale.currencyCode);
	const suppliers = getCanonicalDentalSuppliers();
	return (
	<div className="flex flex-col gap-4 text-xs">
		<div>
			<span className="block font-medium text-[var(--ink-muted)] mb-1.5">
				Поставщик
			</span>
			<DenteSelect
				options={
					suppliers.length > 0
						? suppliers.map((s) => ({
								value: s.id,
								label: s.inn ? `${s.name} (ИНН: ${s.inn})` : s.name,
							}))
						: [{ value: "", label: "Без поставщика" }]
				}
				value={supplierId}
				onChange={onSupplierIdChange}
				ariaLabel="Поставщик"
				testId="express-wb-supplier"
			/>
		</div>

		<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
			<div>
				<label
					htmlFor="express-wb-number-input"
					className="block font-medium text-[var(--ink-muted)] mb-1.5"
				>
					Номер накладной
				</label>
				<DenteInput
					id="express-wb-number-input"
					type="text"
					autoComplete="off"
					aria-label="Номер накладной"
					value={waybillNum}
					onChange={(e) => onWaybillNumChange(e.target.value)}
					placeholder="НАКЛ-2026/10-091"
					className="bg-[var(--paper)] text-[var(--ink)]"
					data-testid="express-wb-number"
				/>
			</div>
			<div>
				<span className="block font-medium text-[var(--ink-muted)] mb-1.5">
					Дата
				</span>
				<DenteDateInput
					mode="date"
					aria-label="Дата накладной"
					value={receiptDate}
					onChange={onReceiptDateChange}
					data-testid="express-wb-date"
				/>
			</div>
		</div>

		<div>
			<label
				htmlFor="express-wb-amount-input"
				className="block font-medium text-[var(--ink-muted)] mb-1.5"
			>
				{`Итоговая сумма, ${currencyMeta.symbol}`}
			</label>
			<DenteInput
				id="express-wb-amount-input"
				type="text"
				inputMode={currencyMeta.inputMode}
				autoComplete="off"
				aria-label="Итоговая сумма"
				value={amountRub}
				error={amountError ?? undefined}
				onChange={(e) => onAmountRubChange(e.target.value)}
				placeholder={currencyMeta.example}
				className="font-semibold tabular-nums bg-[var(--paper)] text-[var(--ink)]"
				data-testid="express-wb-amount"
			/>
		</div>
	</div>
	);
};
