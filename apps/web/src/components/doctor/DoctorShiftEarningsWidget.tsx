/**
 * DoctorShiftEarningsWidget.tsx — Виджет заработка врача за смену.
 */

import React, { useMemo, useState } from "react";
import { Banknote, ChevronDown, Printer, Wallet, X } from "lucide-react";
import {
	calculateChairsideShiftEarnings,
	todayDateKeyInTimeZone,
	type ChairsideShiftEarningsSummary,
	type DoctorShiftAppointment,
} from "@dental/shared";
import { useClinicCapabilities } from "../../hooks/useClinicCapabilities";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { DenteButton, DentePopover } from "../ui";
import { ShiftHudMetricsGrid } from "./shiftWidget/ShiftHudMetricsGrid.js";
import { ShiftHudPatientsAccordion } from "./shiftWidget/ShiftHudPatientsAccordion.js";
import { ShiftHudPayoutBanner } from "./shiftWidget/ShiftHudPayoutBanner.js";
import { printShiftPayslip } from "./shiftWidget/shiftPrintUtils.js";
import "./doctorShiftEarnings.css";

export interface DoctorShiftEarningsWidgetProps {
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly shiftDateIso?: string | undefined;
	readonly commissionPercent?: number | undefined;
	readonly appointments?: readonly DoctorShiftAppointment[] | undefined;
	readonly compact?: boolean | undefined;
	readonly onPrintPayslip?: (() => void) | undefined;
}

export const DoctorShiftEarningsWidget: React.FC<
	DoctorShiftEarningsWidgetProps
> = ({
	doctorId = "",
	doctorName = "Врач",
	shiftDateIso,
	commissionPercent = 0,
	appointments,
	compact = false,
	onPrintPayslip,
}) => {
	const { isSoloDoctor } = useClinicCapabilities();
	const appLogic = useOptionalAppLogicContext();
	const clinicTimezone = appLogic?.dashboard?.clinicSettings?.profile?.timezone;
	const effectiveShiftDateIso = shiftDateIso ?? todayDateKeyInTimeZone(clinicTimezone);
	const [isOpen, setIsOpen] = useState<boolean>(false);
	const [showPatientDetails, setShowPatientDetails] = useState<boolean>(false);

	const effectiveAppointments = useMemo(() => appointments ?? [], [appointments]);
	const summary: ChairsideShiftEarningsSummary = useMemo(() => {
		return calculateChairsideShiftEarnings({
			appointments: effectiveAppointments,
			doctorId,
			doctorName,
			shiftDateIso: effectiveShiftDateIso,
			timeZone: clinicTimezone,
			defaultCommissionPercent: isSoloDoctor ? 0 : commissionPercent,
		});
	}, [
		effectiveAppointments,
		doctorId,
		doctorName,
		effectiveShiftDateIso,
		clinicTimezone,
		commissionPercent,
		isSoloDoctor,
	]);

	if (isSoloDoctor) {
		return null;
	}

	const trigger = (
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => setIsOpen((prev) => !prev)}
			data-testid="btn-toggle-shift-earnings-hud"
			title="Показать расчёт заработка за смену"
			aria-expanded={isOpen}
			aria-haspopup="true"
			leftIcon={<Wallet className="w-3.5 h-3.5 text-[var(--ok-fg)]" />}
			rightIcon={
				<ChevronDown
					className={`w-3 h-3 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
				/>
			}
		>
			<span className="font-mono tabular-nums text-[var(--ok-fg)]">
				{summary.formattedEarnedPayout}
			</span>
			{!compact ? (
				<span className="text-xs text-[var(--ink-muted)] font-normal border-l border-[var(--line)] pl-1.5 hidden sm:inline">
					{summary.patientsCompletedCount} пац.
				</span>
			) : null}
		</DenteButton>
	);

	return (
		<div
			className="doctor-shift-hud-container"
			data-testid="doctor-shift-earnings-widget"
		>
			<DentePopover
				open={isOpen}
				onOpenChange={setIsOpen}
				align="end"
				widthPx={380}
				ariaLabel="Детализация заработка за смену"
				trigger={trigger}
			>
				<div
					className="doctor-shift-hud-popover-inner"
					data-testid="doctor-shift-hud-popover"
				>
					<div className="doctor-shift-hud-header">
						<div className="flex flex-col min-w-0">
							<div className="flex items-center gap-1.5 font-semibold text-xs text-[var(--ink)]">
								<Banknote className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0" />
								<span>Заработок за смену</span>
							</div>
							<div className="text-xs text-[var(--ink-muted)] truncate">
								{summary.shiftDateRu} · {summary.doctorName}
							</div>
						</div>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setIsOpen(false)}
							aria-label="Закрыть панель заработка"
							data-testid="btn-close-shift-hud"
							leftIcon={<X className="w-3.5 h-3.5" />}
						/>
					</div>

					<ShiftHudPayoutBanner summary={summary} />
					<ShiftHudMetricsGrid summary={summary} />

					<div className="mx-3.5 mb-2 px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)] text-center">
						<div className="font-semibold text-[var(--ink)] mb-0.5">
							Формула начисления
						</div>
						<div className="font-mono tabular-nums">
							{summary.formulaExplanationRu}
						</div>
					</div>

					<ShiftHudPatientsAccordion
						summary={summary}
						isOpen={showPatientDetails}
						onToggle={() => setShowPatientDetails((prev) => !prev)}
					/>

					<div className="doctor-shift-hud-footer">
						<span className="text-xs text-[var(--ink-muted)]">
							Общие расходники за счёт клиники
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => printShiftPayslip(summary, onPrintPayslip)}
							data-testid="btn-print-shift-slip"
							title="Распечатать расчёт зарплаты за смену"
							leftIcon={<Printer className="w-3.5 h-3.5" />}
						>
							Печать расчёта
						</DenteButton>
					</div>
				</div>
			</DentePopover>
		</div>
	);
};
