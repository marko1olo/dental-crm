import React from "react";
import { DenteSegmented } from "../../ui/index.js";

interface MobileStatusSegmentedBarProps {
	activeStatus: "all" | "draft" | "signed";
	totalCount: number;
	onStatusChange: (status: "all" | "draft" | "signed") => void;
}

export function MobileStatusSegmentedBar({
	activeStatus,
	totalCount,
	onStatusChange,
}: MobileStatusSegmentedBarProps) {
	return (
		<div className="px-4">
			<DenteSegmented<"all" | "signed" | "draft">
				fullWidth
				size="md"
				ariaLabel="Фильтр по статусу документов"
				value={activeStatus}
				onChange={onStatusChange}
				options={[
					{
						value: "all",
						label: `Все (${totalCount})`,
						shortLabel: `Все (${totalCount})`,
						testId: "mobile-status-all",
					},
					{
						value: "signed",
						label: "СМС-подпись",
						shortLabel: "СМС-подпись",
						testId: "mobile-status-signed",
					},
					{
						value: "draft",
						label: "Требует подписи",
						shortLabel: "На подпись",
						testId: "mobile-status-draft",
					},
				]}
			/>
		</div>
	);
}
