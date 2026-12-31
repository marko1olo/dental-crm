import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { PatientSafetyEvaluationResult } from "../../safetyMath";

interface SafetyStatusBadgeProps {
	evaluation: PatientSafetyEvaluationResult;
}

export const SafetyStatusBadge: React.FC<SafetyStatusBadgeProps> = ({ evaluation }) => {
	const { hasCriticalStopFlags, hasHighRiskFlags } = evaluation;

	return (
		<span
			data-testid="somatic-status-badge"
			className={`text-xs px-2.5 py-1 rounded-md font-bold inline-flex items-center gap-1 border ${
				hasCriticalStopFlags
					? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
					: hasHighRiskFlags
						? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
						: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--line)]"
			}`}
		>
			{hasCriticalStopFlags ? (
				<>
					<AlertTriangle className="w-3.5 h-3.5 text-current shrink-0" />
					<span>Стоп-факторы</span>
				</>
			) : hasHighRiskFlags ? (
				<>
					<AlertTriangle className="w-3.5 h-3.5 text-current shrink-0" />
					<span>Повышенный риск</span>
				</>
			) : (
				<>
					<CheckCircle2 className="w-3.5 h-3.5 text-current shrink-0" />
					<span>Физиологическая норма</span>
				</>
			)}
		</span>
	);
};
