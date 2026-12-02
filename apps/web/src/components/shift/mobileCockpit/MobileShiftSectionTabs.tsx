import React from "react";
import { Calculator, Calendar } from "lucide-react";
import { money } from "../../../AppHelpers";
import { DenteSegmented } from "../../ui";

export interface MobileShiftSectionTabsProps {
	readonly mobileSection: "queue" | "rental";
	readonly onSelectSection: (sec: "queue" | "rental") => void;
	readonly totalAppointmentsCount: number;
	readonly rentalNetProfitRub: number;
}

export const MobileShiftSectionTabs: React.FC<MobileShiftSectionTabsProps> = ({
	mobileSection,
	onSelectSection,
	totalAppointmentsCount,
	rentalNetProfitRub,
}) => (
	<DenteSegmented<"queue" | "rental">
		size="md"
		fullWidth
		value={mobileSection}
		onChange={onSelectSection}
		ariaLabel="Раздел мобильной смены врача"
		options={[
			{
				value: "queue",
				label: `Очередь (${totalAppointmentsCount})`,
				icon: <Calendar className="w-4 h-4 shrink-0" />,
				testId: "mobile-shift-tab-queue",
			},
			{
				value: "rental",
				label: `Субаренда (${money(rentalNetProfitRub)})`,
				icon: <Calculator className="w-4 h-4 shrink-0" />,
				testId: "mobile-shift-tab-rental",
			},
		]}
	/>
);
