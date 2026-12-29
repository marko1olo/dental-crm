import React from "react";
import type {
	DentalHealthIndexResult,
	PatientCabinetSummary,
	PatientInvoiceItem,
	PatientPersonalCabinetData,
} from "../../patientCabinetEngine";
import type { PatientCabinetTab } from "../../modal/types.js";
import { OverviewStatusHero } from "./OverviewStatusHero";
import { OverviewQuickActions } from "./OverviewQuickActions";
import { OverviewNextAppointmentCard } from "./OverviewNextAppointmentCard";
import { OverviewAlertsAndHealth } from "./OverviewAlertsAndHealth";
import { OverviewReceptionQrBanner } from "./OverviewReceptionQrBanner";
import { OverviewSomaticCard } from "./OverviewSomaticCard";
import { OverviewSummaryGrid } from "./OverviewSummaryGrid";
import { getAppointmentCalendarDates } from "./overviewDates";

export { getAppointmentCalendarDates };

export interface OverviewTabProps {
	readonly data: PatientPersonalCabinetData;
	readonly summary: PatientCabinetSummary;
	readonly healthIndex: DentalHealthIndexResult;
	readonly nextApptCountdown: string | null;
	readonly onOpenTab: (tab: PatientCabinetTab) => void;
	readonly onOpenReceptionQr: () => void;
	readonly onOpenCareMemo: () => void;
	readonly onOpenSbpForInvoice: (inv: PatientInvoiceItem) => void;
	readonly onOpenSelfCheckin: () => void;
	readonly onOpenBooking?: () => void;
	readonly onOpenReschedule?: () => void;
	readonly pwaSlot?: React.ReactNode | undefined;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
	data,
	summary,
	healthIndex,
	nextApptCountdown,
	onOpenTab,
	onOpenReceptionQr,
	onOpenCareMemo,
	onOpenSbpForInvoice,
	onOpenSelfCheckin,
	onOpenBooking,
	onOpenReschedule,
	pwaSlot,
}) => {
	const firstUnpaid = data.invoices.find(
		(i) => i.status === "unpaid" || i.status === "partially_paid",
	);

	return (
		<div className="pc-tab-content-container pc-overview-layout" data-testid="pc-overview-tab">
			<OverviewQuickActions
				summary={summary}
				firstUnpaid={firstUnpaid}
				onOpenBooking={onOpenBooking}
				onOpenSbpForInvoice={onOpenSbpForInvoice}
				onOpenTab={onOpenTab}
				onOpenCareMemo={onOpenCareMemo}
				onOpenReceptionQr={onOpenReceptionQr}
			/>

			<div className="pc-overview-grid">
				<div className="pc-overview-main">
					{summary.nextAppointment && (
						<OverviewNextAppointmentCard
							appt={summary.nextAppointment}
							countdown={nextApptCountdown}
							clinicPhone={data.clinicInfo?.phone}
							clinicTimezone={data.clinicInfo?.timezone}
							onOpenSelfCheckin={onOpenSelfCheckin}
							onOpenReceptionQr={onOpenReceptionQr}
							onOpenReschedule={onOpenReschedule}
						/>
					)}
					<OverviewAlertsAndHealth
						summary={summary}
						healthIndex={healthIndex}
						firstUnpaid={firstUnpaid}
						onOpenTab={onOpenTab}
						onOpenSbpForInvoice={onOpenSbpForInvoice}
					/>
					<OverviewSomaticCard data={data} onOpenSelfCheckin={onOpenSelfCheckin} />
				</div>

				<aside className="pc-overview-aside">
					<OverviewReceptionQrBanner data={data} onOpenReceptionQr={onOpenReceptionQr} />
					<OverviewSummaryGrid summary={summary} />
					<OverviewStatusHero data={data} onOpenTab={onOpenTab} />
					{pwaSlot}
				</aside>
			</div>
		</div>
	);
};

export default OverviewTab;
