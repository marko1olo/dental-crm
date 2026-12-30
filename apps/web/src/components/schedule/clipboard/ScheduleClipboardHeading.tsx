import { ChevronDown, ChevronUp, X } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton } from "../../ui";

interface ScheduleClipboardHeadingProps {
	isCollapsed: boolean;
	onToggleCollapse: () => void;
	itemCount: number;
	onClose?: (() => void) | undefined;
}

export const ScheduleClipboardHeading: React.FC<ScheduleClipboardHeadingProps> = ({
	isCollapsed,
	onToggleCollapse,
	itemCount,
	onClose,
}) => {
	return (
		<div className="panel-heading flex items-center justify-between gap-2">
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				className="flex-1 min-w-0 justify-between px-0 hover:bg-transparent text-[var(--ink)]"
				onClick={onToggleCollapse}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						onToggleCollapse();
					}
				}}
				rightIcon={isCollapsed ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
			>
				<span className="inline-flex items-center gap-2 min-w-0">
					<span className="font-semibold text-base text-[var(--ink)]">Буфер расписания</span>
					{itemCount > 0 ? <DenteBadge tone="success">{itemCount}</DenteBadge> : null}
				</span>
			</DenteButton>
			{onClose ? (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть буфер расписания"
					title="Закрыть"
					data-testid="schedule-clipboard-close-btn"
					className="shrink-0"
					leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
				/>
			) : null}
		</div>
	);
};
