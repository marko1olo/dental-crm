import React from "react";
import { Pause, Play, Trash2 } from "lucide-react";
import type { ClinicWorkflow } from "../settingsWorkflowsPanel";
import { DenteButton } from "../../ui";
import { workflowTriggerLabel } from "../settingsWorkflowsPanel";

interface WorkflowItemRowProps {
	wf: ClinicWorkflow;
	isToggling: boolean;
	onToggle: (wf: ClinicWorkflow) => void;
	onDelete: (wf: ClinicWorkflow) => void;
}

export const WorkflowItemRow: React.FC<WorkflowItemRowProps> = ({
	wf,
	isToggling,
	onToggle,
	onDelete,
}) => {
	return (
		<div className="flex items-center justify-between p-3.5 border border-[var(--line)] rounded-xl bg-[var(--paper)]">
			<div className="min-w-0 pr-3">
				<h4 className="m-0 text-sm font-semibold text-[var(--ink)] truncate">{wf.name}</h4>
				<span className="text-xs text-[var(--muted)]">Событие: {workflowTriggerLabel(wf.trigger)}</span>
			</div>
			<div className="flex items-center gap-2 shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onToggle(wf)}
					disabled={isToggling}
					className={`min-h-[44px] sm:min-h-[36px] ${
						wf.active
							? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
							: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]"
					}`}
					leftIcon={wf.active ? <Play size={13} /> : <Pause size={13} />}
				>
					<span>{wf.active ? "Активен" : "Остановлен"}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="destructive"
					size="sm"
					onClick={() => onDelete(wf)}
					title="Удалить уведомление"
					aria-label="Удалить уведомление"
					className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px]"
				>
					<Trash2 size={14} />
				</DenteButton>
			</div>
		</div>
	);
};
