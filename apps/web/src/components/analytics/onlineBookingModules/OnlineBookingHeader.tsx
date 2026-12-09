import React from "react";
import { DenteSegmented, DenteSelect } from "../../ui";
import type { OnlineBookingPeriod } from "./onlineBookingTypes";

interface OnlineBookingHeaderProps {
	readonly period: OnlineBookingPeriod;
	readonly onPeriodChange: (p: OnlineBookingPeriod) => void;
	readonly mobilePrefix?: React.ReactNode | undefined;
}

const PERIOD_OPTIONS: ReadonlyArray<{ value: OnlineBookingPeriod; label: string }> = [
	{ value: "7d", label: "7 дней" },
	{ value: "30d", label: "30 дней" },
	{ value: "90d", label: "Квартал" },
	{ value: "all", label: "Всё время" },
];

export function OnlineBookingHeader({ period, onPeriodChange, mobilePrefix }: OnlineBookingHeaderProps) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<h3 className="hidden md:block text-sm font-semibold text-[var(--ink)] m-0">
				Онлайн-записи и администраторы
			</h3>
			<div className="hidden md:block">
				<DenteSegmented
					options={[...PERIOD_OPTIONS]}
					value={period}
					onChange={onPeriodChange}
					size="sm"
					ariaLabel="Период отчёта"
				/>
			</div>
			<div className={`md:hidden w-full ${mobilePrefix ? "grid grid-cols-2 gap-2" : ""}`}>
				{mobilePrefix}
				<DenteSelect
					ariaLabel="Период отчёта"
					value={period}
					onChange={(val) => {
						const matched = PERIOD_OPTIONS.find((p) => p.value === val);
						if (matched) onPeriodChange(matched.value);
					}}
					options={[...PERIOD_OPTIONS]}
				/>
			</div>
		</div>
	);
}
