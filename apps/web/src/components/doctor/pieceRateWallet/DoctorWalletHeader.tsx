/**
 * DoctorWalletHeader.tsx — Шапка и переключатели периодов сдельной оплаты врача.
 */

import React from "react";
import type { IdentSalaryModel } from "@dental/shared";
import { Calendar, Clock, RefreshCw, Wallet, X } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui";

export interface DoctorWalletHeaderProps {
	readonly doctorName: string;
	readonly doctorSpecialty: string;
	readonly selectedDate: string;
	readonly activePeriodFilter: "today" | "yesterday" | "custom";
	readonly isLoading: boolean;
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

export const DoctorWalletHeader: React.FC<DoctorWalletHeaderProps> = ({
	doctorName,
	doctorSpecialty,
	selectedDate,
	activePeriodFilter,
	isLoading,
	identSalaryModel,
	onIdentSalaryModelChange,
	onClose,
	onSelectToday,
	onSelectYesterday,
	onDateChange,
	onRefresh,
}) => {
	return (
		<div className="dpr-header">
			<div className="dpr-header-top-row">
				<div className="dpr-header-title-block">
					<div className="dpr-icon-badge" aria-hidden="true">
						<Wallet size={22} />
					</div>
					<div>
						<h2 className="dpr-title" data-testid="dpr-title">
							Сдельная оплата и вычеты ЗТЛ
						</h2>
						<div className="dpr-subtitle">
							{doctorName} • {doctorSpecialty}
						</div>
					</div>
				</div>
				{onClose && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть окно сдельной оплаты"
						title="Закрыть"
						data-testid="dpr-header-close-btn"
						className="w-9 px-0 border border-[var(--line)]"
						leftIcon={<X className="w-4 h-4" />}
					/>
				)}
			</div>

			<div className="dpr-controls-row flex-wrap">
				<DenteButton
					variant={activePeriodFilter === "today" ? "primary" : "secondary"}
					size="sm"
					onClick={onSelectToday}
					clinicalAutonomy
					data-testid="dpr-filter-today"
					leftIcon={<Calendar className="w-3.5 h-3.5 hidden md:inline-block" />}
				>
					Сегодня
				</DenteButton>
				<DenteButton
					variant={activePeriodFilter === "yesterday" ? "primary" : "secondary"}
					size="sm"
					onClick={onSelectYesterday}
					clinicalAutonomy
					data-testid="dpr-filter-yesterday"
					leftIcon={<Clock className="w-3.5 h-3.5 hidden md:inline-block" />}
				>
					Вчера
				</DenteButton>
				<input
					type="date"
					value={selectedDate}
					onChange={(e) => {
						if (e.target.value) onDateChange(e.target.value);
					}}
					className="dpr-filter-chip"
					data-testid="dpr-date-picker"
					aria-label="Выбор даты смены"
				/>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onRefresh}
					clinicalAutonomy
					title="Обновить расчет"
					aria-label="Обновить расчет"
					className="w-9 px-0"
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />}
				/>
				{identSalaryModel && onIdentSalaryModelChange && (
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
						ariaLabel="Модель расчёта скидок IDENT"
						testId="dpr-ident-salary-model-select"
						className="min-w-[200px]"
					/>
				)}
			</div>
		</div>
	);
};
