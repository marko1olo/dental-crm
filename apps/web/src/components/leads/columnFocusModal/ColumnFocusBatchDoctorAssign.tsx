/**
 * DENTE Dental CRM — Column Focus Batch Doctor Assignment
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import type { BookableDoctor } from "../leadsKanbanBooking";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";

interface ColumnFocusBatchDoctorAssignProps {
	staff: BookableDoctor[];
	batchTargetDoctorId: string;
	onBatchTargetDoctorIdChange: (id: string) => void;
	onBatchAssign: () => void;
	isProcessingBatch: boolean;
}

export const ColumnFocusBatchDoctorAssign: React.FC<ColumnFocusBatchDoctorAssignProps> = ({
	staff,
	batchTargetDoctorId,
	onBatchTargetDoctorIdChange,
	onBatchAssign,
	isProcessingBatch,
}) => {
	if (staff.length === 0) return null;

	return (
		<div className="flex items-center gap-1.5">
			<DenteSelect
				value={batchTargetDoctorId}
				onChange={onBatchTargetDoctorIdChange}
				className="expanded-focus-bulk-select"
				options={[
					{ value: "", label: "Назначить врача..." },
					...staff.map((doc) => ({
						value: doc.id,
						label: doc.fullName || doc.name || doc.id,
					})),
				]}
			/>
			{batchTargetDoctorId && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onBatchAssign}
					aria-busy={isProcessingBatch}
					className="expanded-focus-bulk-confirm-btn"
				>
					Применить
				</DenteButton>
			)}
		</div>
	);
};
