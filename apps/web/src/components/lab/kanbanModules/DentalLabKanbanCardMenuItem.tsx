import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface DentalLabKanbanCardMenuItemProps {
	readonly icon: React.ReactNode;
	readonly label: string;
	readonly onClick: () => void;
	readonly title?: string;
	readonly testId?: string;
	readonly textColor?: string;
}

export function DentalLabKanbanCardMenuItem({
	icon,
	label,
	onClick,
	title,
	testId,
	textColor,
}: DentalLabKanbanCardMenuItemProps) {
	return (
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			fullWidth
			onClick={onClick}
			title={title}
			role="menuitem"
			data-testid={testId}
			style={{ color: textColor }}
			className="justify-start px-2.5 text-xs font-medium min-h-[44px] sm:min-h-[36px]"
			leftIcon={icon}
		>
			<span className="truncate">{label}</span>
		</DenteButton>
	);
}
