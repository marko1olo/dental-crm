import { FileText, Plus, Truck } from "lucide-react";
import type React from "react";
import { DenteSegmented } from "../../ui/index.js";

export interface MedicalWasteModalNavProps {
	readonly activeTab: "accumulate" | "journal" | "transfer_act";
	readonly setActiveTab: (tab: "accumulate" | "journal" | "transfer_act") => void;
	readonly recordsCount: number;
}

export const MedicalWasteModalNav: React.FC<MedicalWasteModalNavProps> = ({
	activeTab,
	setActiveTab,
	recordsCount,
}) => {
	return (
		<div className="border-b border-[var(--line)] bg-[var(--paper-strong)] px-6 py-2.5 overflow-x-auto">
			<DenteSegmented<"accumulate" | "journal" | "transfer_act">
				value={activeTab}
				onChange={setActiveTab}
				ariaLabel="Разделы журнала медицинских отходов"
				options={[
					{
						value: "accumulate",
						label: "Накопление и взвешивание",
						icon: <Plus className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
					},
					{
						value: "journal",
						label: `Технологический журнал (${recordsCount})`,
						icon: <FileText className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
					},
					{
						value: "transfer_act",
						label: "Акт передачи спецоператору",
						icon: <Truck className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
					},
				]}
			/>
		</div>
	);
};
