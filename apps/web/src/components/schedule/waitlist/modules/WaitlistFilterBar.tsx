import React from "react";
import { Search } from "lucide-react";
import { DenteCheckbox, DenteInput, DenteSelect } from "../../../ui";
import type { TargetSlotInfo } from "../waitlistTypes";

const URGENCY_FILTER_OPTIONS = [
	{ value: "all", label: "Все приоритеты" },
	{ value: "urgent", label: "Острая боль" },
	{ value: "treatment_plan", label: "По плану лечения" },
	{ value: "hygiene", label: "Профгигиена" },
	{ value: "routine", label: "Плановые" },
];

export interface WaitlistFilterBarProps {
	searchQuery: string;
	onSearchChange: (val: string) => void;
	targetSlot?: TargetSlotInfo | null | undefined;
	isSmartMatch: boolean;
	sameDoctorOnly: boolean;
	onSameDoctorOnlyChange: (val: boolean) => void;
	urgencyFilter: string;
	onUrgencyFilterChange: (val: string) => void;
}

export function WaitlistFilterBar({
	searchQuery,
	onSearchChange,
	targetSlot,
	isSmartMatch,
	sameDoctorOnly,
	onSameDoctorOnlyChange,
	urgencyFilter,
	onUrgencyFilterChange,
}: WaitlistFilterBarProps) {
	return (
		<div className="space-y-2 pb-1">
			<DenteInput
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				onClear={() => onSearchChange("")}
				leftIcon={<Search />}
				placeholder="Поиск по пациенту, телефону, врачу..."
			/>

			<div className="flex items-center gap-2 flex-wrap text-xs">
				{targetSlot?.doctorUserId && isSmartMatch && (
					<div className="px-3 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						<DenteCheckbox
							checked={sameDoctorOnly}
							onCheckedChange={onSameDoctorOnlyChange}
							label="Только к этому врачу"
						/>
					</div>
				)}
				<DenteSelect
					value={urgencyFilter}
					onChange={onUrgencyFilterChange}
					options={URGENCY_FILTER_OPTIONS}
					ariaLabel="Фильтр по приоритету"
					className="w-48"
				/>
			</div>
		</div>
	);
}
