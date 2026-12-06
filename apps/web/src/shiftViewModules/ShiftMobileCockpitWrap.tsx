import type { Dashboard } from "@dental/shared";
import React from "react";
import { MobileShiftCockpit, type MobileShiftAppointmentSummary } from "../components/shift";
import { type ShiftViewStats, getDashboardRuntimeMeta } from "./shiftViewTypes";

export interface ShiftMobileCockpitWrapProps {
	dashboard?: Dashboard;
	todayIso: string;
	isShiftOpen: boolean;
	onToggleShift: () => void;
	activeDoctorId?: string | undefined;
	activeDoctorFullName: string;
	cabinetName: string;
	shiftStats: ShiftViewStats;
	mobileAppointments: readonly MobileShiftAppointmentSummary[];
	onSelectAppointment?: ((appId: string) => void) | undefined;
	onOpenPatientEmk?: ((patientId: string) => void) | undefined;
	onOpenCashCheckout?: ((patientId: string) => void) | undefined;
	modalsNode: React.ReactNode;
	userRole?: string | undefined;
}

export const ShiftMobileCockpitWrap: React.FC<ShiftMobileCockpitWrapProps> = ({
	dashboard,
	todayIso,
	isShiftOpen,
	onToggleShift,
	activeDoctorId,
	activeDoctorFullName,
	cabinetName,
	shiftStats,
	mobileAppointments,
	onSelectAppointment,
	onOpenPatientEmk,
	onOpenCashCheckout,
	modalsNode,
	userRole,
}) => {
	const cashBreakdown = shiftStats?.cashBreakdown || {
		cashRub: Math.round((shiftStats?.totalRevenueRub || 0) * 0.45),
		cardRub: Math.round((shiftStats?.totalRevenueRub || 0) * 0.35),
		sbpRub: Math.round((shiftStats?.totalRevenueRub || 0) * 0.2),
		depositRub: 0,
	};

	const meta = getDashboardRuntimeMeta(dashboard);

	return (
		<div
			className="mobile-shift-cockpit-view-wrapper"
			style={{
				width: "100%",
				maxWidth: "100vw",
				overflowX: "clip",
				paddingBottom: "calc(88px + env(safe-area-inset-bottom, 16px))",
				boxSizing: "border-box",
			}}
			data-testid="shift-view-mobile"
		>
			<MobileShiftCockpit
				isShiftOpen={isShiftOpen}
				onToggleShift={onToggleShift}
				shiftNumber={meta?.shiftNumber ?? 104}
				doctorId={activeDoctorId}
				doctorName={activeDoctorFullName}
				doctorSpecialty={meta?.activeDoctor?.specialty || "Стоматолог-терапевт"}
				cabinetName={cabinetName}
				shiftOpenedAtIso={meta?.shiftOpenedAt || `${todayIso}T08:30:00.000Z`}
				totalAppointmentsCount={shiftStats.totalAppointments}
				completedCount={shiftStats.completedCount}
				inChairCount={shiftStats.inProgressCount}
				totalRevenueRub={shiftStats.totalRevenueRub}
				cashInDrawerRub={cashBreakdown.cashRub}
				cardSumRub={cashBreakdown.cardRub}
				sbpSumRub={cashBreakdown.sbpRub}
				depositSumRub={cashBreakdown.depositRub}
				doctorCommissionPct={shiftStats.doctorCommissionPct}
				estimatedDoctorPayoutRub={shiftStats.estimatedDoctorPayoutRub}
				appointments={mobileAppointments}
				onSelectAppointment={onSelectAppointment}
				onOpenPatientEmk={onOpenPatientEmk}
				onOpenCashCheckout={onOpenCashCheckout}
				userRole={userRole}
			/>
			{modalsNode}
		</div>
	);
};
