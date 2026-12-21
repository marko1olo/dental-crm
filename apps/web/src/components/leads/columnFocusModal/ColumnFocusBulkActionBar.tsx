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
import { DenteSelect } from "../../ui/DenteSelect";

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

				<DenteSelect
					value=""
					placeholder="Перенести пачку в этап..."
					onChange={(val) => {
						if (isStringUnionValue(val, LEAD_STATUS_VALUES)) {
							onBatchMoveToStage(val);
						}
					}}
					className="expanded-focus-bulk-select"
					options={[
						{ value: "new", label: "1. Новые" },
						{ value: "contacted", label: "2. Квалифицированные" },
						{ value: "consult_booked", label: "3. Консультация" },
						{ value: "showed_up", label: "4. Дошли" },
						{ value: "no_answer", label: "Недозвон" },
						{ value: "trash", label: "Отказ" },
					]}
				/>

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
					leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			</div>
		</div>
	);
};
