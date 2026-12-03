import React from "react";
import type { AiRecognitionJob } from "@dental/shared";
import { ClipboardList } from "lucide-react";
import { aiJobKindLabels } from "../../../AppConstants";
import { recognitionTargetLabels } from "../../../workspaceUiLabels";
import { DenteBadge, DenteButton, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import { AiRecognitionJobDetail } from "./AiRecognitionJobDetail";
import {
	STATUS_LABELS,
	formatWhen,
	previewText,
} from "./aiRecognitionJobsConstants";

export interface AiRecognitionJobsTableProps {
	jobs: AiRecognitionJob[];
	expandedId: string | null;
	onToggleExpand: (id: string | null) => void;
	onOpenInWorkbench: (job: AiRecognitionJob) => void;
}

export const AiRecognitionJobsTable: React.FC<AiRecognitionJobsTableProps> = ({
	jobs,
	expandedId,
	onToggleExpand,
	onOpenInWorkbench,
}) => {
	const expandedJob = expandedId ? jobs.find((j) => j.id === expandedId) ?? null : null;

	const columns: readonly DenteVirtualColumn<AiRecognitionJob>[] = [
		{
			key: "createdAt",
			header: "Когда",
			render: (job) => <span className="whitespace-nowrap font-mono text-xs">{formatWhen(job.createdAt)}</span>,
		},
		{
			key: "kind",
			header: "Вид",
			render: (job) => <span>{aiJobKindLabels[job.kind] ?? job.kind}</span>,
		},
		{
			key: "target",
			header: "Цель",
			render: (job) => <span>{recognitionTargetLabels[job.target] ?? job.target}</span>,
		},
		{
			key: "status",
			header: "Статус",
			render: (job) => (
				<DenteBadge
					tone={job.status === "accepted" ? "success" : job.status === "failed" ? "danger" : "info"}
					data-testid={`ai-recognition-job-status-${job.id}`}
				>
					{STATUS_LABELS[job.status] ?? job.status}
				</DenteBadge>
			),
		},
		{
			key: "confidence",
			header: "Увер.",
			render: (job) => <span className="font-mono">{Math.round(job.confidence * 100)}%</span>,
		},
		{
			key: "sourceLabel",
			header: "Источник",
			widthClass: "max-w-[160px]",
			render: (job) => (
				<span className="block truncate" title={job.sourceLabel}>
					{job.sourceLabel || "—"}
				</span>
			),
		},
		{
			key: "result",
			header: "Результат",
			widthClass: "max-w-[220px]",
			render: (job) => (
				<span className="text-[var(--muted)]">{previewText(job.resultText || job.inputText)}</span>
			),
		},
		{
			key: "actions",
			header: "Действие",
			align: "right",
			render: (job) => (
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
			),
		},
	];

	return (
		<div
			className="ai-jobs-table-wrap mt-3 space-y-2"
			data-testid="ai-recognition-jobs-list"
		>
			<DenteVirtualTable
				rows={jobs}
				columns={columns}
				getRowKey={(job) => job.id}
				rowHeightPx={52}
				containerHeightPx={380}
				onRowClick={(job) => onToggleExpand(expandedId === job.id ? null : job.id)}
				ariaLabel="Журнал ИИ-распознавания"
				renderMobileCard={(job) => (
					<div
						className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs"
						data-testid={`ai-recognition-job-row-${job.id}`}
						onClick={() => onToggleExpand(expandedId === job.id ? null : job.id)}
					>
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold text-[var(--ink)]">{aiJobKindLabels[job.kind] ?? job.kind}</span>
							<DenteBadge tone={job.status === "accepted" ? "success" : job.status === "failed" ? "danger" : "info"}>
								{STATUS_LABELS[job.status] ?? job.status}
							</DenteBadge>
						</div>
						<div className="text-[var(--muted)]">{previewText(job.resultText || job.inputText)}</div>
						<div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onOpenInWorkbench(job)}
								leftIcon={<ClipboardList className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								В лабораторию
							</DenteButton>
						</div>
					</div>
				)}
			/>
			{expandedJob && <AiRecognitionJobDetail job={expandedJob} />}
		</div>
	);
};
