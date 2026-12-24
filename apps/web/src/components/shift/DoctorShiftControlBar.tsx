import React from "react";
import { ChairStatusQuickToggle } from "./controlBarModules/ChairStatusQuickToggle";
import { DoctorShiftActionsMenu } from "./controlBarModules/DoctorShiftActionsMenu";
import { ShiftKpiMetricStrip } from "./controlBarModules/ShiftKpiMetricStrip";
import { DoctorShiftPrimaryButtons } from "./controlBarModules/DoctorShiftPrimaryButtons";
import { DoctorShiftControlLeft } from "./controlBarModules/DoctorShiftControlLeft";
import type {
	ChairOperationalStatus,
	DoctorShiftControlBarProps,
	DoctorShiftFinancialMode,
	DoctorShiftStats,
	ShiftOperationalState,
} from "./controlBarModules/shiftControlBarTypes";

export type {
	ChairOperationalStatus,
	DoctorShiftControlBarProps,
	DoctorShiftFinancialMode,
	DoctorShiftStats,
	ShiftOperationalState,
};

export const DoctorShiftControlBar: React.FC<DoctorShiftControlBarProps> = React.memo(({
	isShiftOpen,
	onToggleShift,
	onOpenPayrollModal,
	onOpenT13Timesheet,
	shiftStats,
	doctorName,
	cabinetName = "Кабинет №1",
	isOffline = false,
	financialMode = "piece_rate",
	onChangeFinancialMode,
	chairRentalNetIncomeRub = 0,
	chairRentalRentExpenseRub = 0,
	onOpenChairRentalAct,
	chairStatus,
	onChangeChairStatus,
	onPrintPreliminaryReport,
	onCallAssistant,
	hidePayrollControls = false,
	hideDoctorIncomeMetrics = false,
	hideOpenShiftWhenClosed = false,
	userRole,
	className = "",
}) => {
	const cleanDocName = doctorName
		? doctorName.replace(/^(доктор|д-р|врач)\s+/i, "").trim()
		: "Врач не назначен";
	const isChairRental = financialMode === "chair_rental";

	return (
		<section
			className={`doctor-shift-control-bar ${className}`.trim()}
			aria-label="Управление сменой врача и сводка заработка"
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "12px",
				padding: "12px 16px",
				marginBottom: "12px",
				boxShadow: "var(--shadow-1)",
				display: "flex",
				flexDirection: "column",
				gap: "10px",
			}}
			data-testid="doctor-shift-control-bar"
		>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
				<DoctorShiftControlLeft
					isShiftOpen={isShiftOpen}
					cleanDocName={cleanDocName}
					cabinetName={cabinetName}
					shiftStats={shiftStats}
					isOffline={isOffline}
					userRole={userRole}
				/>

				<div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, flexWrap: "wrap" }}>
					{onChangeChairStatus && (
						<ChairStatusQuickToggle currentStatus={chairStatus} onChangeStatus={onChangeChairStatus} />
					)}
					<DoctorShiftPrimaryButtons
						isShiftOpen={isShiftOpen}
						onToggleShift={onToggleShift}
						isChairRental={isChairRental}
						onOpenPayrollModal={onOpenPayrollModal}
						hidePayrollControls={hidePayrollControls}
						hideOpenShiftWhenClosed={hideOpenShiftWhenClosed}
					/>
					<DoctorShiftActionsMenu
						onPrintPreliminaryReport={onPrintPreliminaryReport}
						onCallAssistant={hidePayrollControls ? undefined : onCallAssistant}
						onOpenT13Timesheet={hidePayrollControls ? undefined : onOpenT13Timesheet}
					/>
				</div>
			</div>

			<ShiftKpiMetricStrip
				shiftStats={shiftStats}
				isChairRental={isChairRental}
				chairRentalNetIncomeRub={chairRentalNetIncomeRub}
				chairRentalRentExpenseRub={chairRentalRentExpenseRub}
				onOpenPayrollModal={onOpenPayrollModal}
				onOpenChairRentalAct={onOpenChairRentalAct}
				hidePayrollControls={hidePayrollControls}
				hideDoctorIncomeMetrics={hideDoctorIncomeMetrics}
			/>
		</section>
	);
});

DoctorShiftControlBar.displayName = "DoctorShiftControlBar";
export const DoctorShiftHeaderBar = DoctorShiftControlBar;
