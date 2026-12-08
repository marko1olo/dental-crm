import { Calendar, Eye, FileCheck, Sliders, Wrench } from "lucide-react";
import type React from "react";
import type { WarrantyTab } from "../types";
import { DenteSegmented } from "../../../ui";

export interface WarrantyModalTabsProps {
	activeTab: WarrantyTab;
	setActiveTab: (tab: WarrantyTab) => void;
	checkupScheduleCount: number;
	remediationsCount: number;
}

export const WarrantyModalTabs: React.FC<WarrantyModalTabsProps> = ({
	activeTab,
	setActiveTab,
	checkupScheduleCount,
	remediationsCount,
}) => {
	return (
		<DenteSegmented<WarrantyTab>
			ariaLabel="Разделы гарантийного паспорта"
			className="max-sm:flex max-sm:justify-between max-sm:w-full max-sm:gap-0.5 [&>button]:max-sm:px-1.5 [&>button]:max-sm:text-[11.5px] [&>button>span:first-child]:max-sm:hidden [&>button]:max-md:min-h-[44px]"
			value={activeTab}
			onChange={setActiveTab}
			options={[
				{
					value: "editor",
					label: "Позиции гарантии",
					shortLabel: "Позиции",
					icon: <Sliders className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "preview",
					label: "Паспорт (A4 / A5)",
					shortLabel: "Паспорт",
					icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "schedule",
					label: "График осмотров",
					shortLabel: "Осмотры",
					count: checkupScheduleCount,
					icon: <Calendar className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "conditions",
					label: "Правила клиники",
					shortLabel: "Правила",
					icon: <FileCheck className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "remediation",
					label: "Переделка (0 ₽)",
					shortLabel: "Переделка",
					...(remediationsCount > 0 ? { count: remediationsCount } : {}),
					icon: <Wrench className="w-4 h-4" strokeWidth={1.75} />,
				},
			]}
		/>
	);
};
