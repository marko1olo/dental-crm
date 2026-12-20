import React from "react";
import { Calculator, Calendar, Download, Printer, User } from "lucide-react";
import { DenteButton, DenteDateInput, DenteSelect } from "../../../components/ui";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import type { PayrollDoctorOption } from "./types";

export interface PayrollTabHeaderProps {
	readonly doctorsList: readonly PayrollDoctorOption[];
	readonly selectedDoctorId: string;
	readonly onSelectDoctorId: (id: string) => void;
	readonly periodStart: string;
	readonly onPeriodStartChange: (val: string) => void;
	readonly periodEnd: string;
	readonly onPeriodEndChange: (val: string) => void;
	readonly specialtyTitle: string;
	readonly onExportCsv: () => void;
	readonly onPrintPayslip: () => void;
}

export function PayrollTabHeader({
	doctorsList,
	selectedDoctorId,
	onSelectDoctorId,
	periodStart,
	onPeriodStartChange,
	periodEnd,
	onPeriodEndChange,
	specialtyTitle,
	onExportCsv,
	onPrintPayslip,
}: PayrollTabHeaderProps): React.JSX.Element {
	const doctorOptions =
		doctorsList.length === 0
			? [{ value: "", label: "Врачи не зарегистрированы" }]
			: doctorsList.map((doc) => ({ value: doc.id, label: doc.name }));

	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 sm:p-4 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-xs">
			<div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 flex-wrap">
				<div className="flex items-center gap-2 flex-wrap">
					<div className="flex items-center gap-1.5 min-w-[200px]">
						<User className="w-4 h-4 text-[var(--primary)] shrink-0" />
						<DenteSelect
							value={selectedDoctorId}
							onChange={onSelectDoctorId}
							options={doctorOptions}
							ariaLabel="Выбор врача"
						/>
					</div>

					<span className="text-[11px] sm:text-xs px-2.5 py-1 rounded-full bg-[var(--primary)]/10 text-[var(--primary)] border border-[var(--primary)]/20 font-medium">
						{specialtyTitle}
					</span>
				</div>

				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] flex-wrap">
					<Calendar className="w-3.5 h-3.5 shrink-0" />
					<DenteDateInput
						mode="date"
						value={periodStart}
						onChange={onPeriodStartChange}
						containerClassName="w-[125px] shrink-0"
						className="h-8 px-1.5 rounded-md border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] font-mono text-xs"
						aria-label="Начало расчетного периода"
					/>
					<span>—</span>
					<DenteDateInput
						mode="date"
						value={periodEnd}
						onChange={onPeriodEndChange}
						containerClassName="w-[125px] shrink-0"
						className="h-8 px-1.5 rounded-md border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] font-mono text-xs"
						aria-label="Конец расчетного периода"
					/>
				</div>
			</div>

			<div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onExportCsv}
					clinicalAutonomy
					className="flex-1 sm:flex-initial"
					title="Выгрузить расчетную ведомость в формате CSV (1C:Предприятие)"
					data-testid="btn-export-doctor-payslip"
					id="btn-export-doctor-payslip"
					leftIcon={<Download className="w-3.5 h-3.5 text-[var(--primary)]" />}
				>
					<span className="hidden sm:inline">Экспорт ведомости (CSV)</span>
					<span className="sm:hidden">Экспорт CSV</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onPrintPayslip}
					clinicalAutonomy
					className="flex-1 sm:flex-initial"
					title="Печать официального расчетного листка (A4)"
					leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary)]" />}
				>
					Расчетный листок
				</DenteButton>

				<DenteButton
					variant="primary"
					size="md"
					data-testid="btn-open-doctor-payroll-studio"
					onClick={() => {
						useModalOrchestratorStore.getState().openStudio({ kind: "doctor_payroll" });
					}}
					clinicalAutonomy
					className="flex-1 sm:flex-initial shrink-0"
					title="Открыть Студию расчета зарплат и закрытия периода"
					leftIcon={<Calculator className="w-3.5 h-3.5" />}
				>
					<span className="hidden sm:inline">Студия зарплат</span>
					<span className="sm:hidden">Ведомость</span>
				</DenteButton>
			</div>
		</div>
	);
}
