import type React from "react";
import { getCanonicalDentalSuppliers } from "../acceptanceWaybillsEngine.js";
import { DenteInput, DenteSelect } from "../../ui/index.js";

export interface ExpressWaybillFormBodyProps {
	readonly supplierId: string;
	readonly waybillNum: string;
	readonly receiptDate: string;
	readonly amountRub: string;
	readonly amountError?: string | null | undefined;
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
	onSupplierIdChange,
	onWaybillNumChange,
	onReceiptDateChange,
	onAmountRubChange,
}) => {
	const suppliers = getCanonicalDentalSuppliers();
	return (
	<div className="p-4 flex flex-col gap-3 text-xs">
		<div>
			<span className="block font-semibold text-[var(--muted)] mb-1">
				1. Поставщик:
			</span>
			<DenteSelect
				options={
					suppliers.length > 0
						? suppliers.map((s) => ({
								value: s.id,
								label: s.inn ? `${s.name} (ИНН: ${s.inn})` : s.name,
							}))
						: [{ value: "", label: "Укажите поставщика в полной форме прихода" }]
				}
				value={supplierId}
				onChange={onSupplierIdChange}
				ariaLabel="Поставщик"
				testId="express-wb-supplier"
			/>
		</div>

		<div className="grid grid-cols-2 gap-2">
			<div>
				<span className="block font-semibold text-[var(--muted)] mb-1">
					2. Номер накладной:
				</span>
				<DenteInput
					type="text"
					aria-label="Номер накладной"
					value={waybillNum}
					onChange={(e) => onWaybillNumChange(e.target.value)}
					placeholder="НАКЛ-2026/10-091"
					data-testid="express-wb-number"
				/>
			</div>
			<div>
				<span className="block font-semibold text-[var(--muted)] mb-1">
					3. Дата:
				</span>
				<DenteInput
					type="date"
					aria-label="Дата накладной"
					value={receiptDate}
					onChange={(e) => onReceiptDateChange(e.target.value)}
					data-testid="express-wb-date"
				/>
			</div>
		</div>

		<div>
			<span className="block font-semibold text-[var(--muted)] mb-1">
				4. Итоговая сумма (₽):
			</span>
			<DenteInput
				type="text"
				inputMode="decimal"
				aria-label="Итоговая сумма"
				value={amountRub}
				error={amountError ?? undefined}
				onChange={(e) => onAmountRubChange(e.target.value)}
				placeholder="45 000"
				className="font-bold text-[var(--primary)]"
				data-testid="express-wb-amount"
			/>
		</div>
	</div>
	);
};
