import React from "react";
import "../../../styles/modules/mobile-shift.css";
import { DoctorShiftEarningsCard } from "../cashSection/DoctorShiftEarningsCard";
import { useMobileShiftCockpit } from "./useMobileShiftCockpit";
import { ShiftMetricsHeader } from "./ShiftMetricsHeader";
import { MobileShiftCockpitUI } from "./MobileShiftCockpitUI";
import { ShiftActionsToolbar } from "./ShiftActionsToolbar";
import type { MobileShiftCockpitProps } from "./types";

export const MobileShiftCockpit: React.FC<MobileShiftCockpitProps> = (props) => {
	const state = useMobileShiftCockpit(props);
	const showDoctorEarningsCard =
		props.userRole === "doctor" ||
		props.userRole === "solo_doctor" ||
		props.userRole === "head_doctor" ||
		props.userRole === "owner";

	return (
		<main
			className="mobile-shift-cockpit min-w-0"
			data-testid="mobile-shift-cockpit"
			aria-label="Мобильная смена врача и кассовый узел"
		>
			<div className="mobile-shift-body">
				<ShiftMetricsHeader {...props} {...state} topbarOnly />
				<ShiftMetricsHeader {...props} {...state} heroOnly hideRevenueSummary={showDoctorEarningsCard} />
				{showDoctorEarningsCard ? (
					<DoctorShiftEarningsCard
						totalRevenueRub={props.totalRevenueRub ?? 0}
						doctorCommissionPct={props.doctorCommissionPct ?? null}
						estimatedDoctorPayoutRub={props.estimatedDoctorPayoutRub ?? 0}
						doctorId={props.doctorId}
						userRole={props.userRole}
						doctorFullName={props.doctorName}
						completedPatientsCount={props.completedCount ?? 0}
						totalAppointmentsCount={props.totalAppointmentsCount ?? 0}
						onPrintStatement={() => {
							if (typeof window !== "undefined") {
								window.print();
							}
						}}
					/>
				) : null}
				<MobileShiftCockpitUI {...props} {...state} embeddedInCockpit />
			</div>

			<ShiftActionsToolbar {...props} {...state} />
		</main>
	);
};
