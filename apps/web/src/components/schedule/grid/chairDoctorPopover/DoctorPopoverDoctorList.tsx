/**
 * DoctorPopoverDoctorList.tsx — Scrollable doctor list inside chair popover.
 */

import React from "react";
import { UserCheck } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { ScheduleChairDoctorPopoverProps } from "./chairDoctorPopoverTypes";

interface DoctorPopoverDoctorListProps {
	chair: ScheduleChairDoctorPopoverProps["chair"];
	doctors: ScheduleChairDoctorPopoverProps["doctors"];
	assignment: ScheduleChairDoctorPopoverProps["assignment"];
	handleConfirmAssignDoctor: ScheduleChairDoctorPopoverProps["handleConfirmAssignDoctor"];
	onClose: () => void;
}

export function DoctorPopoverDoctorList({
	chair,
	doctors,
	assignment,
	handleConfirmAssignDoctor,
	onClose,
}: DoctorPopoverDoctorListProps) {
	return (
		<div className="flex flex-col gap-1 max-h-[160px] overflow-y-auto">
			<span className="text-xs font-semibold text-[var(--ink-muted)]">
				Выберите врача
			</span>
			{doctors.map((doc) => {
				const isCurrent = assignment?.doctorId === doc.id;
				return (
					<DenteButton
						key={doc.id}
						type="button"
						variant="secondary"
						size="sm"
						fullWidth
						onClick={() => {
							handleConfirmAssignDoctor(
								chair.id,
								doc.id,
								assignment?.shiftPreset === "morning" ||
									assignment?.shiftPreset === "evening"
									? assignment.shiftPreset
									: "full",
							);
							onClose();
						}}
						className={`min-h-[44px] justify-between rounded-xl font-semibold ${
							isCurrent
								? "border-[var(--teal)] bg-[var(--teal-soft,var(--paper-soft))] text-[var(--teal-text)] shadow-xs"
								: "hover:bg-[var(--paper-soft)]"
						}`}
						style={{ minHeight: "44px" }}
						data-testid={`chair-doctor-option-${chair.id}-${doc.id}`}
						rightIcon={
							isCurrent ? (
								<UserCheck size={14} className="ml-1 shrink-0 text-[var(--teal-text)]" />
							) : undefined
						}
					>
						{doc.fullName}
					</DenteButton>
				);
			})}
		</div>
	);
}
