import React from "react";
import { CircleDot, Layers } from "lucide-react";
import { DenteSegmented } from "../ui";
import type { JawOrOcclusionTarget } from "./jawOcclusionTypes";

export interface JawOcclusionTabsProps {
	readonly activeTab: JawOrOcclusionTarget;
	readonly onSelectTab: (tab: JawOrOcclusionTarget) => void;
}

export const JawOcclusionTabs: React.FC<JawOcclusionTabsProps> = ({
	activeTab,
	onSelectTab,
}) => {
	return (
		<div className="p-3 border-b border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f1f5f9)]/50">
			<DenteSegmented<JawOrOcclusionTarget>
				size="sm"
				fullWidth
				value={activeTab}
				onChange={onSelectTab}
				ariaLabel="Отдел челюсти и прикус"
				options={[
					{
						value: "JU",
						label: "В/Ч (JU) Верхняя",
						icon: <Layers className="w-4 h-4 shrink-0" />,
						testId: "jaw-tab-ju",
					},
					{
						value: "C",
						label: "Прикус (C) Окклюзия",
						icon: <CircleDot className="w-4 h-4 shrink-0" />,
						testId: "jaw-tab-c",
					},
					{
						value: "JL",
						label: "Н/Ч (JL) Нижняя",
						icon: <Layers className="w-4 h-4 shrink-0" />,
						testId: "jaw-tab-jl",
					},
				]}
			/>
		</div>
	);
};
