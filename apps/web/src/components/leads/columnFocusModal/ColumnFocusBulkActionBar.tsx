/**
 * DENTE Dental CRM — Column Focus Bulk Operations Bar
 * Mandate 8b (<= 120 lines)
 */

import { ArrowRight, Download, X } from "lucide-react";
import React from "react";
import { LEAD_STATUS_VALUES } from "../../../store/leadsStore";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { ColumnFocusBatchDoctorAssign } from "./ColumnFocusBatchDoctorAssign";
import type { ColumnFocusBulkActionBarProps } from "./filterTypes";
import { DenteButton } from "../../ui/DenteButton";

export const ColumnFocusBulkActionBar: React.FC<
	ColumnFocusBulkActionBarProps
> = ({
	selectedLeadIds,
	totalDisplayLeads,
	onToggleSelectAll,
	nextStageInfo,
	isProcessingBatch,
	onBatchAdvance,
	onBatchMoveToStage,
	staff,
	batchTargetDoctorId,
	onBatchTargetDoctorIdChange,
	onBatchAssign,
	onExportCsv,
	onClearSelection,
}) => {
	if (selectedLeadIds.size === 0) return null;

	return (
		<div className="expanded-focus-bulk-bar" data-testid="focus-bulk-bar">
			<div className="flex items-center gap-2">
				<span className="expanded-focus-bulk-count">
					Выбрано: <strong>{selectedLeadIds.size}</strong> из{" "}
					{totalDisplayLeads}
				</span>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleSelectAll}
					className="expanded-focus-bulk-link"
				>
					{selectedLeadIds.size === totalDisplayLeads
						? "Снять выбор"
						: "Выбрать все"}
				</DenteButton>
			</div>

			<div className="expanded-focus-bulk-actions">
				{nextStageInfo && (
					<DenteButton
						variant="primary"
						size="sm"
						aria-busy={isProcessingBatch}
						onClick={onBatchAdvance}
						rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
						className="expanded-focus-bulk-primary-btn"
						data-testid="focus-batch-advance-btn"
					>
						{nextStageInfo.label} ({selectedLeadIds.size})
					</DenteButton>
				)}

				<select
					onChange={(e) => {
						const val = e.target.value;
						if (isStringUnionValue(val, LEAD_STATUS_VALUES)) {
							onBatchMoveToStage(val);
							e.target.value = "";
						}
					}}
					defaultValue=""
					aria-busy={isProcessingBatch}
					className="expanded-focus-bulk-select"
				>
					<option value="" disabled>
						Перенести пачку в этап...
					</option>
					<option value="new">1. Новые</option>
					<option value="contacted">2. Квалифицированные</option>
					<option value="consult_booked">3. Консультация</option>
					<option value="showed_up">4. Дошли</option>
					<option value="no_answer">Недозвон</option>
					<option value="trash">Отказ</option>
				</select>

				<ColumnFocusBatchDoctorAssign
					staff={staff}
					batchTargetDoctorId={batchTargetDoctorId}
					onBatchTargetDoctorIdChange={onBatchTargetDoctorIdChange}
					onBatchAssign={onBatchAssign}
					isProcessingBatch={isProcessingBatch}
				/>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onExportCsv(true)}
					leftIcon={<Download className="w-3.5 h-3.5" />}
					className="expanded-focus-bulk-secondary-btn"
					title="Экспорт выбранных лидов в CSV"
				>
					Экспорт ({selectedLeadIds.size})
				</DenteButton>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClearSelection}
					className="expanded-focus-bulk-cancel-btn !px-1.5"
					title="Снять выделение"
					aria-label="Снять выделение"
				>
					<X className="w-3.5 h-3.5" />
				</DenteButton>
			</div>
		</div>
	);
};
