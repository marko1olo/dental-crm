import React from "react";
import type {
	MobileShiftAppointmentSummary,
	MobileShiftCockpitProps,
	MobileShiftConsumableItem,
} from "./types";
import { MobileShiftQueueSection } from "./MobileShiftQueueSection";

export interface MobileShiftCockpitUIProps extends MobileShiftCockpitProps {
	consumables: MobileShiftConsumableItem[];
	handleAdjustConsumable: (id: string, delta: number) => void;
	activePatientFilter: "all" | "in_chair" | "waiting" | "payment";
	setActivePatientFilter: (f: "all" | "in_chair" | "waiting" | "payment") => void;
	filteredAppointments: readonly MobileShiftAppointmentSummary[];
	embeddedInCockpit?: boolean | undefined;
}

export const MobileShiftCockpitUI: React.FC<MobileShiftCockpitUIProps> = ({
	isShiftOpen,
	appointments = [],
	totalAppointmentsCount = 6,
	completedCount = 4,
	inChairCount = 1,
	activePatientFilter,
	setActivePatientFilter,
	filteredAppointments,
	onSelectAppointment,
	onOpenPatientEmk,
	onOpenCashCheckout,
	onOpenSchedule,
	embeddedInCockpit = false,
	userRole,
}) => {
	const showPaymentTab =
		userRole === "owner" ||
		userRole === "solo_doctor" ||
		userRole === "administrator" ||
		userRole === "senior_admin" ||
		userRole === "registrar" ||
		userRole === "cashier" ||
		userRole === "accountant";
	const waitingCount = appointments.filter((apt) => apt.statusKey === "waiting").length;
	const paymentCount = appointments.filter(
		(apt) => apt.statusKey === "payment" || apt.statusKey === "completed",
	).length;

	return (
		<div
			className="mobile-shift-ui-container"
			style={{
				width: "100%",
				display: "flex",
				flexDirection: "column",
				gap: "12px",
				paddingBottom: embeddedInCockpit ? "8px" : "calc(88px + env(safe-area-inset-bottom, 16px))",
				boxSizing: "border-box",
			}}
		>
			<MobileShiftQueueSection
				totalAppointmentsCount={totalAppointmentsCount}
				completedCount={completedCount}
				inChairCount={inChairCount}
				waitingCount={waitingCount}
				paymentCount={paymentCount}
				activePatientFilter={activePatientFilter}
				setActivePatientFilter={setActivePatientFilter}
				filteredAppointments={filteredAppointments}
				onSelectAppointment={onSelectAppointment}
				onOpenPatientEmk={onOpenPatientEmk}
				onOpenCashCheckout={showPaymentTab ? onOpenCashCheckout : undefined}
				onOpenSchedule={onOpenSchedule}
				showPaymentTab={showPaymentTab}
				hideEmptyState={embeddedInCockpit && Boolean(isShiftOpen) && totalAppointmentsCount === 0}
			/>
		</div>
	);
};
