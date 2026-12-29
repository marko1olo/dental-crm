import React from "react";
import { useTranslation } from "../../i18n";
import type { DoctorShiftCashSummary } from "./doctorShiftClose/doctorShiftCloseTypes";
import { printEncashmentStatement } from "./shiftPrintStatements";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine";
import { DoctorShiftCashHeader } from "./cashSection/DoctorShiftCashHeader";
import { DoctorShiftCashChannelsGrid } from "./cashSection/DoctorShiftCashChannelsGrid";
import { DoctorShiftEncashmentControls } from "./cashSection/DoctorShiftEncashmentControls";
import {
	DoctorShiftEarningsCard,
	isDoctorEarningsRoleVisible,
} from "./cashSection/DoctorShiftEarningsCard";

export interface DoctorShiftCashSectionProps {
	readonly cashSummary?: DoctorShiftCashSummary | undefined;
	readonly totalRevenueRub: number;
	readonly doctorCommissionPct?: number | null | undefined;
	readonly estimatedDoctorPayoutRub: number;
	readonly doctorId?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onPrintStatement?: (() => void) | undefined;
	readonly className?: string | undefined;
	readonly userRole?: string | undefined;
	readonly completedPatientsCount?: number | undefined;
	readonly totalAppointmentsCount?: number | undefined;
	readonly hideDuplicateKpiGrid?: boolean | undefined;
}

export const DoctorShiftCashSection: React.FC<DoctorShiftCashSectionProps> = ({
	cashSummary,
	totalRevenueRub,
	doctorCommissionPct = null,
	estimatedDoctorPayoutRub,
	doctorId,
	doctorFullName = "",
	clinicName = isDemoShowcaseMode() ? "ООО «Денте Стоматология»" : "",
	clinicTimezone,
	onPrintStatement,
	className = "",
	userRole = "doctor",
	completedPatientsCount = 0,
	totalAppointmentsCount = 0,
	hideDuplicateKpiGrid = false,
}) => {
	const { t } = useTranslation("nav");
	// Strict role separation (F13 / Mandate 8n):
	// Clinic cash register & safe encashment belong ONLY to cashier / front-desk shift operators,
	// NEVER on the Doctor Shift board (even when viewed by owner/manager).
	const isCashShiftOperator =
		userRole === "administrator" ||
		userRole === "cashier" ||
		userRole === "senior_admin";

	if (!isCashShiftOperator) {
		if (!isDoctorEarningsRoleVisible(userRole)) {
			return null;
		}
		return (
			<DoctorShiftEarningsCard
				totalRevenueRub={totalRevenueRub}
				doctorCommissionPct={doctorCommissionPct}
				estimatedDoctorPayoutRub={estimatedDoctorPayoutRub}
				doctorId={doctorId}
				userRole={userRole}
				doctorFullName={doctorFullName}
				completedPatientsCount={completedPatientsCount}
				totalAppointmentsCount={totalAppointmentsCount}
				onPrintStatement={onPrintStatement}
				hideDuplicateKpiGrid={hideDuplicateKpiGrid}
				className={className}
			/>
		);
	}

	// Administrator / Owner Perspective: Clinic cashier operations and safe encashment.
	const cashRub = cashSummary?.cashRub ?? 0;
	const cardRub = cashSummary?.cardRub ?? 0;
	const sbpRub = cashSummary?.sbpRub ?? 0;
	const depositRub = cashSummary?.depositRub ?? 0;
	const effectiveTotalRub =
		cashSummary?.totalRevenueRub ??
		((cashRub + cardRub + sbpRub + depositRub) > 0
			? (cashRub + cardRub + sbpRub + depositRub)
			: totalRevenueRub);

	const handleDefaultPrint = () => {
		if (onPrintStatement) {
			onPrintStatement();
			return;
		}

		printEncashmentStatement({
			doctorFullName,
			clinicName: clinicName || t("nav.shiftClinicFallback"),
			encashmentAmount: cashRub,
			effectiveTotalRub,
			cashRub,
			cardRub,
			sbpRub,
			depositRub,
			doctorCommissionPct: doctorCommissionPct,
			estimatedDoctorPayoutRub,
			clinicTimezone,
		});
	};

	return (
		<section
			className={`doctor-shift-cash-section ${className}`.trim()}
			aria-label={t("nav.shiftCashSectionAria")}
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "12px",
				padding: "16px",
				boxShadow: "var(--shadow-1)",
				display: "flex",
				flexDirection: "column",
				gap: "14px",
			}}
			data-testid="doctor-shift-cash-section"
		>
			<DoctorShiftCashHeader onPrintStatement={handleDefaultPrint} />
			<DoctorShiftCashChannelsGrid
				cashRub={cashRub}
				cardRub={cardRub}
				sbpRub={sbpRub}
				depositRub={depositRub}
			/>
			<DoctorShiftEncashmentControls
				cashRub={cashRub}
				effectiveTotalRub={effectiveTotalRub}
			/>
		</section>
	);
};
