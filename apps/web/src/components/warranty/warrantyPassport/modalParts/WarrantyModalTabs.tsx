import { Calendar, Eye, FileCheck, Sliders, Sparkles } from "lucide-react";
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
			className="max-sm:flex-wrap max-sm:overflow-visible max-sm:w-full [&>button]:max-md:min-h-[45px]"
			value={activeTab}
			onChange={setActiveTab}
			options={[
				{
					value: "editor",
					label: "Позиции и регламент гарантии",
					shortLabel: "Позиции",
					icon: <Sliders className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "preview",
					label: "Гарантийный паспорт (A4 / A5)",
					shortLabel: "Паспорт",
					icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "schedule",
					label: "График чекапов",
					shortLabel: "Чекапы",
					count: checkupScheduleCount,
					icon: <Calendar className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "conditions",
					label: "Правила ухода и гарантии клиники",
					shortLabel: "Правила",
					icon: <FileCheck className="w-4 h-4" strokeWidth={1.75} />,
				},
				{
					value: "remediation",
					label: "Гарантийная переделка (0 ₽)",
					shortLabel: "Переделка",
					...(remediationsCount > 0 ? { count: remediationsCount } : {}),
					icon: <Sparkles className="w-4 h-4" strokeWidth={1.75} />,
				},
			]}
		/>
	);
};
