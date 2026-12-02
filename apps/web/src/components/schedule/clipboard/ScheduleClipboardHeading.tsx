import { ChevronDown, ChevronUp } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton } from "../../ui";

interface ScheduleClipboardHeadingProps {
	isCollapsed: boolean;
	onToggleCollapse: () => void;
	itemCount: number;
}

export const ScheduleClipboardHeading: React.FC<ScheduleClipboardHeadingProps> = ({
	isCollapsed,
	onToggleCollapse,
	itemCount,
}) => {
	return (
		<DenteButton
			variant="ghost"
			size="md"
			fullWidth
			className="panel-heading justify-between px-0 hover:bg-transparent text-[var(--ink)]"
			onClick={onToggleCollapse}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onToggleCollapse();
				}
			}}
			rightIcon={isCollapsed ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
		>
			<span className="inline-flex items-center gap-2">
				<span className="font-semibold text-base text-[var(--ink)]">Буфер расписания</span>
				{itemCount > 0 ? <DenteBadge tone="success">{itemCount}</DenteBadge> : null}
			</span>
		</DenteButton>
	);
};
