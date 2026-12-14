/**
 * DENTE Dental CRM — Schedule View Mode Segmented Control (SSOT)
 * Apple HIG Segmented Bar for schedule views: [ Лента | Сетка | Кабинеты ]
 * Mandate 8am (Strict Button Hierarchy & Tokens), Mandate 8d (Zero-Clipping).
 */

import React from "react";
import { Armchair, LayoutGrid, List } from "lucide-react";
import { DenteSegmented } from "../../ui";

export type ScheduleViewMode = "timeline" | "grid" | "chairs";

export interface ScheduleViewModeSwitchProps {
	viewMode?: ScheduleViewMode | undefined;
	onViewModeChange?: ((mode: ScheduleViewMode) => void) | undefined;
}

export function ScheduleViewModeSwitch({
	viewMode = "grid",
	onViewModeChange,
}: ScheduleViewModeSwitchProps) {
	if (!onViewModeChange) return null;

	const currentMode: ScheduleViewMode = viewMode || "grid";

	return (
		<div
			className="schedule-view-mode-segmented hidden sm:inline-flex shrink-0 select-none"
			data-testid="schedule-view-mode-segmented-control"
		>
			<DenteSegmented<ScheduleViewMode>
				size="sm"
				ariaLabel="Режим отображения расписания"
				value={currentMode}
				onChange={onViewModeChange}
				className="[&_[role=tab]]:px-2"
				options={[
					{
						value: "timeline",
						label: "Лента",
						icon: <List size={13} className="shrink-0 opacity-80" aria-hidden="true" />,
						testId: "schedule-view-mode-timeline",
					},
					{
						value: "grid",
						label: "Сетка",
						icon: <LayoutGrid size={13} className="shrink-0 opacity-80" aria-hidden="true" />,
						testId: "schedule-view-mode-grid",
					},
					{
						value: "chairs",
						label: "Кабинеты",
						icon: <Armchair size={13} className="shrink-0 opacity-80" aria-hidden="true" />,
						testId: "schedule-view-mode-chairs",
					},
				]}
			/>
		</div>
	);
}

export default ScheduleViewModeSwitch;
