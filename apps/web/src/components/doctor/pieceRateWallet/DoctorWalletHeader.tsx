/**
 * DoctorWalletHeader.tsx — Шапка и переключатели периодов сдельной оплаты врача.
 */

import React from "react";
import type { IdentSalaryModel } from "@dental/shared";
import { RefreshCw, Wallet, X } from "lucide-react";
import {
	DenteButton,
	DenteDateInput,
	DenteSegmented,
	DenteSelect,
	type DenteSegmentedOption,
} from "../../ui";
import { formatRuDate } from "./ReconciliationModal.js";

export interface DoctorWalletHeaderProps {
	readonly doctorName: string;
	readonly doctorSpecialty: string;
	readonly selectedDate: string;
	readonly activePeriodFilter: "today" | "yesterday" | "custom";
	readonly isLoading: boolean;
	readonly isSoloDoctor?: boolean | undefined;
	readonly embeddedInModal?: boolean | undefined;
	readonly identSalaryModel?: IdentSalaryModel | undefined;
	readonly onIdentSalaryModelChange?: ((model: IdentSalaryModel) => void) | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly onSelectToday: () => void;
	readonly onSelectYesterday: () => void;
	readonly onDateChange: (date: string) => void;
	readonly onRefresh: () => void;
}

const IDENT_MODEL_OPTIONS = [
	{ value: "gross_before_discount", label: "От прайса (до скидки)" },
	{ value: "net_proportional_discount", label: "Пропорционально скидке" },
	{ value: "net_doctor_bears_discount", label: "Скидка за счёт врача" },
] as const;

const PERIOD_OPTIONS: ReadonlyArray<DenteSegmentedOption<"today" | "yesterday">> = [
	{ value: "today", label: "Сегодня", testId: "dpr-filter-today" },
	{ value: "yesterday", label: "Вчера", testId: "dpr-filter-yesterday" },
];

export const DoctorWalletHeader: React.FC<DoctorWalletHeaderProps> = ({
	doctorName,
	doctorSpecialty,
	selectedDate,
	activePeriodFilter,
	isLoading,
	isSoloDoctor = false,
	embeddedInModal = false,
	identSalaryModel,
	onIdentSalaryModelChange,
	onClose,
	onSelectToday,
	onSelectYesterday,
	onDateChange,
	onRefresh,
}) => {
	const segmentedValue =
		activePeriodFilter === "yesterday" ? "yesterday" : "today";

	const showStandaloneClose = Boolean(onClose && !embeddedInModal);

	return (
		<div className="dpr-header">
			{!embeddedInModal ? (
				<div className="dpr-header-top-row">
					<div className="dpr-header-title-block">
						<div className="dpr-icon-badge" aria-hidden="true">
							<Wallet className="w-5 h-5" />
						</div>
						<div>
							<h2 className="dpr-title" data-testid="dpr-title">
								{isSoloDoctor
									? "Выручка и наряды ЗТЛ"
									: "Сдельная оплата и вычеты ЗТЛ"}
							</h2>
							<div className="dpr-subtitle">
								{doctorName} · {doctorSpecialty}
							</div>
						</div>
					</div>
					{showStandaloneClose ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onClose}
							aria-label="Закрыть окно сдельной оплаты"
							title="Закрыть"
							data-testid="dpr-header-close-btn"
							leftIcon={<X className="w-4 h-4" />}
						/>
					) : null}
				</div>
			) : null}

			<div className="dpr-controls-row flex-wrap w-full">
				<div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto min-w-0">
					<DenteSegmented
						size="sm"
						value={segmentedValue}
						onChange={(val) => {
							if (val === "today") onSelectToday();
							else onSelectYesterday();
						}}
						options={PERIOD_OPTIONS}
						ariaLabel="Выбор периода смены"
						className="shrink-0"
					/>

					<div className="dpr-ru-date-input relative flex-1 min-w-[132px] sm:flex-none sm:w-[156px] shrink-0">
						<DenteDateInput
							mode="date"
							value={selectedDate}
							onChange={(val) => {
								if (val) onDateChange(val);
							}}
							data-testid="dpr-date-picker"
							aria-label="Выбор даты смены"
							className="text-transparent selection:bg-transparent caret-transparent max-md:pr-8 max-md:pl-2.5"
						/>
						<span
							aria-hidden="true"
							data-testid="dpr-date-ru-label"
							className="pointer-events-none absolute left-3 max-md:left-2.5 top-1/2 -translate-y-1/2 font-mono tabular-nums text-sm max-md:text-[13px] text-[var(--ink)]"
						>
							{formatRuDate(selectedDate)}
						</span>
					</div>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onRefresh}
						clinicalAutonomy
						title="Обновить расчёт"
						aria-label="Обновить расчёт"
						className="shrink-0 max-md:w-11 max-md:px-0"
						leftIcon={
							<RefreshCw
								className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
							/>
						}
					/>
				</div>

				{!isSoloDoctor && identSalaryModel && onIdentSalaryModelChange ? (
					<DenteSelect
						value={identSalaryModel}
						onChange={(val) => {
							if (
								val === "gross_before_discount" ||
								val === "net_proportional_discount" ||
								val === "net_doctor_bears_discount"
							) {
								onIdentSalaryModelChange(val);
							}
						}}
						options={[...IDENT_MODEL_OPTIONS]}
						ariaLabel="Модель расчёта скидок"
						testId="dpr-ident-salary-model-select"
						className="min-w-[200px]"
					/>
				) : null}
			</div>
		</div>
	);
};
