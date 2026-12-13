/**
 * DoctorPopoverActions.tsx — Chair popover bottom action buttons (bind, unassign, full modal).
 */

import React from "react";
import { Clock, Pin, XCircle } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { ScheduleChairDoctorPopoverProps } from "./chairDoctorPopoverTypes";

interface DoctorPopoverActionsProps {
	chair: ScheduleChairDoctorPopoverProps["chair"];
	targetDocId: string;
	hasDoctor: boolean;
	handleBindDoctorToChair: ScheduleChairDoctorPopoverProps["handleBindDoctorToChair"];
	handleUnassignDoctor: ScheduleChairDoctorPopoverProps["handleUnassignDoctor"];
	openAssignModal: ScheduleChairDoctorPopoverProps["openAssignModal"];
	onClose: () => void;
}

export function DoctorPopoverActions({
	chair,
	targetDocId,
	hasDoctor,
	handleBindDoctorToChair,
	handleUnassignDoctor,
	openAssignModal,
	onClose,
}: DoctorPopoverActionsProps) {
	return (
		<div className="flex flex-col gap-1 pt-1 border-t border-[var(--line)]">
			<DenteButton
				variant="secondary"
				size="sm"
				fullWidth
				onClick={() => {
					if (targetDocId) handleBindDoctorToChair(chair.id, targetDocId);
					onClose();
				}}
				className="justify-start"
				data-testid={`chair-popover-bind-doctor-${chair.id}`}
				leftIcon={<Pin />}
			>
				Закрепить врача за креслом
			</DenteButton>
			{hasDoctor && (
				<DenteButton
					variant="destructive"
					size="sm"
					fullWidth
					onClick={() => {
						handleUnassignDoctor(chair.id);
						onClose();
					}}
					className="justify-start"
					data-testid={`chair-popover-unassign-${chair.id}`}
					leftIcon={<XCircle />}
				>
					Снять врача с кресла
				</DenteButton>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => {
					openAssignModal(chair.id);
					onClose();
				}}
				className="justify-start"
				data-testid={`btn-chair-open-full-modal-${chair.id}`}
				leftIcon={<Clock />}
			>
				Расширенная настройка
			</DenteButton>
		</div>
	);
}
