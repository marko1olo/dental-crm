import React from "react";
import { getCurrencySpec, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";
import type { CashBoxSummary, CashFlowMode } from "./types";

interface CashFlowFormInputsProps {
	readonly cashFlowMode: CashFlowMode;
	readonly cashFlowAmount: string;
	readonly setCashFlowAmount: (val: string) => void;
	readonly cashInDrawerRub: number;
	readonly cashFlowBasis: string;
	readonly setCashFlowBasis: (val: string) => void;
	readonly cashFlowPerson: string;
	readonly setCashFlowPerson: (val: string) => void;
	readonly cashBoxes?: readonly CashBoxSummary[] | undefined;
	readonly fromCashBoxId?: string | undefined;
	readonly setFromCashBoxId?: ((val: string) => void) | undefined;
	readonly toCashBoxId?: string | undefined;
	readonly setToCashBoxId?: ((val: string) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CashFlowFormInputs: React.FC<CashFlowFormInputsProps> = ({
	cashFlowMode,
	cashFlowAmount,
	setCashFlowAmount,
	cashInDrawerRub,
	cashFlowBasis,
	setCashFlowBasis,
	cashFlowPerson,
	setCashFlowPerson,
	cashBoxes = [],
	fromCashBoxId = "",
	setFromCashBoxId,
	toCashBoxId = "",
	setToCashBoxId,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencySpec = getCurrencySpec(effectiveCurrency);
	const amountStep =
		currencySpec.minorUnitDigits === 0
			? "1"
			: currencySpec.minorUnitDigits === 3
				? "0.001"
				: "0.01";
	const amountPlaceholder =
		currencySpec.minorUnitDigits === 0
			? "0"
			: currencySpec.minorUnitDigits === 3
				? "0.000"
				: "0.00";
	const currencySymbol = currencySpec.symbol;
	const formatAmount = (val: number, trimWholeFraction = false) =>
		formatMajorDisplayMoney(val, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction,
		});
	const isCashIn = cashFlowMode === "cash_in";
	const isTransfer = cashFlowMode === "transfer";
	const selectedSourceBox = cashBoxes.find((b) => b.id === fromCashBoxId);
	const effectiveAvailableRub = isTransfer
		? selectedSourceBox?.balanceRub ?? cashInDrawerRub
		: cashInDrawerRub;

	return (
		<div className="space-y-4">
			{isTransfer && (
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteSelect
						id="cash-flow-from-box"
						label="Из кассы (откуда)"
						value={fromCashBoxId}
						onChange={(val) => setFromCashBoxId?.(val)}
						testId="select-cash-transfer-from"
						options={
							cashBoxes.length === 0
								? [{ value: "", label: "Кассы загружаются…" }]
								: cashBoxes.map((box) => ({
										value: box.id,
										label: `${box.name} (${formatAmount(box.balanceRub)})`,
									}))
						}
					/>

					<DenteSelect
						id="cash-flow-to-box"
						label="В кассу (куда)"
						value={toCashBoxId}
						onChange={(val) => setToCashBoxId?.(val)}
						testId="select-cash-transfer-to"
						options={
							cashBoxes.length === 0
								? [{ value: "", label: "Кассы загружаются…" }]
								: cashBoxes.map((box) => ({
										value: box.id,
										label: `${box.name} (${formatAmount(box.balanceRub)})`,
									}))
						}
					/>
				</div>
			)}

			<div>
				<DenteInput
					id="cash-flow-amount-input"
					label={`Сумма операции (${currencySymbol})`}
					type="number"
					step={amountStep}
					min="0"
					placeholder={amountPlaceholder}
					value={cashFlowAmount}
					onChange={(e) => setCashFlowAmount(e.target.value)}
					data-testid="input-cash-flow-amount"
					rightSlot={<span className="text-sm font-semibold text-[var(--ink-muted)]">{currencySymbol}</span>}
					className="text-lg font-semibold font-mono tabular-nums"
				/>

				<div className="flex items-center gap-1.5 mt-2 flex-wrap">
					{[500, 1000, 5000, 10000].map((amt) => (
						<DenteButton
							key={amt}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setCashFlowAmount(String(amt))}
						>
							+{formatAmount(amt, true)}
						</DenteButton>
					))}
					{!isCashIn && effectiveAvailableRub > 0 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setCashFlowAmount(String(effectiveAvailableRub))}
							className="bg-[var(--warning-soft)]"
						>
							Вся сумма ({formatAmount(effectiveAvailableRub)})
						</DenteButton>
					)}
				</div>
			</div>

			<DenteInput
				id="cash-flow-basis-input"
				label="Основание операции / Назначение платежа"
				type="text"
				placeholder={
					isTransfer
						? "Например: Перевод выручки на расчётный счёт"
						: "Например: Внесение разменной монеты на начало смены"
				}
				value={cashFlowBasis}
				onChange={(e) => setCashFlowBasis(e.target.value)}
				data-testid="input-cash-flow-basis"
			/>

			{!isTransfer && (
				<DenteInput
					id="cash-flow-person-input"
					label={
						isCashIn
							? "ФИО плательщика / сотрудника (необязательно)"
							: "ФИО получателя / инкассатора (необязательно)"
					}
					type="text"
					placeholder={isCashIn ? "ФИО вносителя" : "ФИО получателя"}
					value={cashFlowPerson}
					onChange={(e) => setCashFlowPerson(e.target.value)}
					data-testid="input-cash-flow-person"
				/>
			)}
		</div>
	);
};
