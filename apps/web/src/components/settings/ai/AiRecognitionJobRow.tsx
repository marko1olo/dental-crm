import React from "react";
import type { AiRecognitionJob } from "@dental/shared";
import { ClipboardList } from "lucide-react";
import { aiJobKindLabels } from "../../../AppConstants";
import { recognitionTargetLabels } from "../../../workspaceUiLabels";
import { DenteBadge, DenteButton } from "../../ui";
import {
	STATUS_LABELS,
	formatWhen,
	previewText,
} from "./aiRecognitionJobsConstants";
import { AiRecognitionJobDetail } from "./AiRecognitionJobDetail";

export interface AiRecognitionJobRowProps {
	job: AiRecognitionJob;
	isOpen: boolean;
	onToggle: () => void;
	onOpenInWorkbench: (job: AiRecognitionJob) => void;
}

export const AiRecognitionJobRow: React.FC<AiRecognitionJobRowProps> = ({
	job,
	isOpen,
	onToggle,
	onOpenInWorkbench,
}) => {
	return (
		<div
			data-testid={`ai-recognition-job-row-${job.id}`}
			className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2 text-xs"
			onClick={onToggle}
		>
			<div className="flex items-center justify-between gap-2">
				<span className="font-mono text-[var(--muted)]">{formatWhen(job.createdAt)}</span>
				<span>{aiJobKindLabels[job.kind] ?? job.kind} · {recognitionTargetLabels[job.target] ?? job.target}</span>
				<DenteBadge
					tone={job.status === "accepted" ? "success" : job.status === "failed" ? "danger" : "info"}
					data-testid={`ai-recognition-job-status-${job.id}`}
				>
					{STATUS_LABELS[job.status] ?? job.status}
				</DenteBadge>
			</div>
			<div className="flex items-center justify-between gap-2">
				<span className="text-[var(--muted)] truncate">{previewText(job.resultText || job.inputText)}</span>
				<div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid={`ai-recognition-job-open-${job.id}`}
						onClick={() => onOpenInWorkbench(job)}
						leftIcon={<ClipboardList className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						В лабораторию
					</DenteButton>
				</div>
			</div>
			{isOpen && <AiRecognitionJobDetail job={job} />}
		</div>
	);
};
