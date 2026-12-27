import React from "react";
import { Calculator, Calendar } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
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
}) => {
	const { t, formatMoney } = useClinicLocale();
	return (
	<DenteSegmented<"queue" | "rental">
		size="md"
		fullWidth
		value={mobileSection}
		onChange={onSelectSection}
		ariaLabel={t("nav.shiftMobileSectionAria")}
		options={[
			{
				value: "queue",
				label: t("nav.shiftMobileTabQueue", { count: totalAppointmentsCount }),
				icon: <Calendar className="w-4 h-4 shrink-0" />,
				testId: "mobile-shift-tab-queue",
			},
			{
				value: "rental",
				label: t("nav.shiftMobileTabRental", { amount: formatMoney(rublesToKopecks(rentalNetProfitRub)) }),
				icon: <Calculator className="w-4 h-4 shrink-0" />,
				testId: "mobile-shift-tab-rental",
			},
		]}
	/>
	);
};
