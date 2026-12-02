import React from "react";
import type { AiRecognitionJob } from "@dental/shared";

export interface AiRecognitionJobDetailProps {
	job: AiRecognitionJob;
}

export const AiRecognitionJobDetail: React.FC<AiRecognitionJobDetailProps> = ({
	job,
}) => {
	return (
		<div
			data-testid={`ai-recognition-job-detail-${job.id}`}
			className="mt-3 p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2"
		>
			{job.suggestedNextStep && (
				<p className="m-0 text-xs">
					<strong>Следующий шаг: </strong>
					{job.suggestedNextStep}
				</p>
			)}
			{job.resultText ? (
				<pre className="m-0 whitespace-pre-wrap break-words font-sans text-xs leading-relaxed">
					{job.resultText}
				</pre>
			) : (
				<p className="m-0 text-[var(--muted)] text-xs">
					Результат ещё пуст
					{job.status === "queued" || job.status === "running"
						? " — задача в работе."
						: "."}
				</p>
			)}
			{job.warnings.length > 0 && (
				<ul className="mt-2 mb-0 pl-4 text-xs text-[var(--warn-fg)]">
					{job.warnings.map((w) => (
						<li key={w}>{w}</li>
					))}
				</ul>
			)}
		</div>
	);
};
