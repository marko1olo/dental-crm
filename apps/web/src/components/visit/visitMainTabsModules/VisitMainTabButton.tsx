import React from "react";
import { DenteButton } from "../../ui";
import type { TabItemConfig, VisitSubViewTab } from "./visitMainTabDefinitions";

export interface VisitMainTabButtonProps {
	readonly tab: TabItemConfig;
	readonly isActive: boolean;
	readonly onSelect: (tab: VisitSubViewTab) => void;
}

export function VisitMainTabButton({ tab, isActive, onSelect }: VisitMainTabButtonProps) {
	const Icon = tab.icon;
	return (
		<DenteButton
			type="button"
			role="tab"
			variant={isActive ? "primary" : "secondary"}
			size="sm"
			data-testid={tab.testId}
			aria-selected={isActive}
			className={`shrink-0 whitespace-nowrap ${tab.minHeightClass || "max-md:min-h-[38px] sm:h-8"} ${isActive ? "active" : ""}`}
			onClick={() => onSelect(tab.id)}
			leftIcon={<Icon className="w-3.5 h-3.5 shrink-0" />}
		>
			<span className="whitespace-nowrap flex-shrink-0 min-w-max">
				{tab.shortLabel === tab.fullLabel ? (
					tab.shortLabel
				) : (
					<>
						<span className="sm:hidden">{tab.shortLabel}</span>
						<span className="hidden sm:inline">{tab.fullLabel}</span>
					</>
				)}
			</span>
		</DenteButton>
	);
}
