import { MoreVertical } from "lucide-react";
import React from "react";
import { GridAppointmentMenu } from "../GridAppointmentMenu";
import { GridAppointmentQuickActions } from "../GridAppointmentQuickActions";
import type { AppointmentQuickActionsMenuProps } from "./appointmentCardTypes";
import { DenteButton } from "../../ui";
import { SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS } from "./AppointmentCardChips";

export const AppointmentHeaderQuickActions: React.FC<
	AppointmentQuickActionsMenuProps
> = (props) => {
	const {
		appointment: a,
		pName,
		patObj,
		docObj,
		effectiveChairs,
		doctors,
		dashboard,
		isHovered,
		isMenuOpen,
		onAppointmentClick,
		onToggleMenu,
		onCloseMenu,
		onQuickStatusChange,
		onAdjustDuration,
		onShiftLateness,
		onReassignChair,
		onReassignDoctor,
		onFreeSlotToWaitlist,
	} = props;

	return (
		<div className="flex items-center gap-1 shrink-0">
			{/* 1-Click Stage Transitions */}
			{onQuickStatusChange && (
				<GridAppointmentQuickActions
					appointment={a}
					pName={pName}
					patObj={patObj}
					isHovered={isHovered}
					onQuickStatusChange={onQuickStatusChange}
				/>
			)}

			{/* Actions menu trigger */}
			<div className="relative shrink-0">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onToggleMenu(a.id);
					}}
					className={`appointment-action-more select-none touch-manipulation ${SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS}`}
					title="Все действия визита"
					aria-label="Дополнительные действия визита"
					aria-expanded={isMenuOpen}
					leftIcon={<MoreVertical size={14} />}
				/>
				<GridAppointmentMenu
					appointment={a}
					pName={pName}
					patObj={patObj}
					docObj={docObj}
					effectiveChairs={effectiveChairs}
					doctors={doctors}
					dashboard={dashboard}
					isMenuOpen={isMenuOpen}
					onAppointmentClick={onAppointmentClick}
					onCloseMenu={onCloseMenu}
					onQuickStatusChange={onQuickStatusChange}
					onAdjustDuration={onAdjustDuration}
					onShiftLateness={onShiftLateness}
					onReassignChair={onReassignChair}
					onReassignDoctor={onReassignDoctor}
					onFreeSlotToWaitlist={onFreeSlotToWaitlist}
				/>
			</div>
		</div>
	);
};
