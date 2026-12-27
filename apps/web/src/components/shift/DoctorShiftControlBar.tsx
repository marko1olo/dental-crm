import React from "react";
import { useTranslation } from "../../i18n";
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
	cabinetName,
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
	const { t } = useTranslation("nav");
	const resolvedCabinetName = cabinetName ?? t("nav.shiftDefaultCabinet");
	const cleanDocName = doctorName
		? doctorName.replace(/^(доктор|д-р|врач|dr\.?|د\.?)\s+/i, "").trim()
		: "";
	const isChairRental = financialMode === "chair_rental";

	return (
		<section
			className={`doctor-shift-control-bar ${className}`.trim()}
			aria-label={t("nav.shiftControlBarAria")}
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "12px",
				padding: "10px 16px",
				marginBottom: "8px",
				boxShadow: "var(--shadow-1)",
				display: "flex",
				flexDirection: "column",
				gap: "8px",
			}}
			data-testid="doctor-shift-control-bar"
		>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
				<DoctorShiftControlLeft
					isShiftOpen={isShiftOpen}
					cleanDocName={cleanDocName}
					cabinetName={resolvedCabinetName}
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
