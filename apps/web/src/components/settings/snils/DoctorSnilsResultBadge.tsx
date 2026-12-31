import { AlertCircle, CheckCircle2 } from "lucide-react";
import type React from "react";
import type { SnilsValidationResult } from "./doctorSnilsTypes";

export const DoctorSnilsResultBadge: React.FC<{
	readonly result: SnilsValidationResult;
}> = ({ result }) => {
	const isOk = result.ok;
	const icon = isOk ? (
		<CheckCircle2 className="w-4 h-4 text-current shrink-0 mt-0.5" aria-hidden="true" />
	) : (
		<AlertCircle className="w-4 h-4 text-current shrink-0 mt-0.5" aria-hidden="true" />
	);

	const bgClass = isOk
		? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
		: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]";

	return (
		<div className={`flex items-start gap-2 text-xs p-2.5 rounded-lg border ${bgClass}`}>
			{icon}
			<div className="min-w-0 flex-1">
				<p className="font-medium m-0 leading-snug">{result.message}</p>
				{result.formatted ? (
					<p className="text-[11px] mt-1 m-0">
						Форматированный СНИЛС:{" "}
						<code className="font-mono bg-[var(--paper)] px-1.5 py-0.5 rounded border border-[var(--line)] text-[var(--ink)]">
							{result.formatted}
						</code>
					</p>
				) : null}
			</div>
		</div>
	);
};
