/**
 * PieceRateCategoryRevenueInputs.tsx
 *
 * Ввод выручки и процентных ставок врача по направлениям (Терапия, Ортопедия, Хирургия, Гигиена).
 * Модуль декомпозирован согласно Мандату 8b (строго <= 120 строк).
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../../../i18n/formatDisplayMoney";
import { StrictNumericDraftInput } from "../../StrictNumericDraftInput";

export interface PieceRateCategoryRevenueInputsProps {
	readonly therapyRub: number;
	readonly setTherapyRub: (val: number) => void;
	readonly therapyRatePct: number;
	readonly setTherapyRatePct: (val: number) => void;

	readonly orthopedicsRub: number;
	readonly setOrthopedicsRub: (val: number) => void;
	readonly orthopedicsRatePct: number;
	readonly setOrthopedicsRatePct: (val: number) => void;

	readonly surgeryRub: number;
	readonly setSurgeryRub: (val: number) => void;
	readonly surgeryRatePct: number;
	readonly setSurgeryRatePct: (val: number) => void;

	readonly hygieneRub: number;
	readonly setHygieneRub: (val: number) => void;
	readonly hygieneRatePct: number;
	readonly setHygieneRatePct: (val: number) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
}

export const PieceRateCategoryRevenueInputs: React.FC<PieceRateCategoryRevenueInputsProps> = ({
	therapyRub,
	setTherapyRub,
	therapyRatePct,
	setTherapyRatePct,
	orthopedicsRub,
	setOrthopedicsRub,
	orthopedicsRatePct,
	setOrthopedicsRatePct,
	surgeryRub,
	setSurgeryRub,
	surgeryRatePct,
	setSurgeryRatePct,
	hygieneRub,
	setHygieneRub,
	hygieneRatePct,
	setHygieneRatePct,
	currencyCode,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const categories = [
		{ label: "Терапия:", rub: therapyRub, setRub: setTherapyRub, rate: therapyRatePct, setRate: setTherapyRatePct },
		{ label: "Ортопедия:", rub: orthopedicsRub, setRub: setOrthopedicsRub, rate: orthopedicsRatePct, setRate: setOrthopedicsRatePct },
		{ label: "Хирургия:", rub: surgeryRub, setRub: setSurgeryRub, rate: surgeryRatePct, setRate: setSurgeryRatePct },
		{ label: "Гигиена:", rub: hygieneRub, setRub: setHygieneRub, rate: hygieneRatePct, setRate: setHygieneRatePct },
	];

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3">
			<span className="text-xs font-bold text-[var(--ink)] block">
				Выручка и процентная ставка врача по направлениям:
			</span>

			{categories.map((c) => (
				<div key={c.label} className="grid grid-cols-12 gap-2 items-start">
					<span className="col-span-4 text-xs font-medium text-[var(--ink)] pt-2">{c.label}</span>
					<div className="col-span-5">
						<StrictNumericDraftInput
							mode="rubles"
							currencyCode={effectiveCurrency}
							value={c.rub}
							onValidChange={c.setRub}
							placeholder={currencyMeta.placeholder}
							rightSlot={<span className="text-[10px] text-[var(--muted)]">{currencyMeta.symbol}</span>}
							aria-label={`${c.label} выручка`}
						/>
					</div>
					<div className="col-span-3">
						<StrictNumericDraftInput
							mode="percent"
							value={c.rate}
							onValidChange={c.setRate}
							rightSlot={<span className="text-[10px] text-[var(--muted)]">%</span>}
							aria-label={`${c.label} ставка`}
						/>
					</div>
				</div>
			))}
		</div>
	);
};
