import React from "react";
import { Check, Circle } from "lucide-react";
import { DEFAULT_EMK_PROTOCOL_STEPS } from "./constants";
import type { EmkProtocolStep, EmkProtocolStepId } from "./types";
import { DenteButton } from "../../ui";

export interface EmkProtocolStepperProps {
	readonly steps?: readonly EmkProtocolStep[];
	readonly activeStepId?: EmkProtocolStepId;
	readonly onSelectStep?: (stepId: EmkProtocolStepId) => void;
	readonly className?: string;
}

export function EmkProtocolStepper({
	steps = DEFAULT_EMK_PROTOCOL_STEPS,
	activeStepId = "complaints",
	onSelectStep,
	className,
}: EmkProtocolStepperProps) {
	return (
		<div
			className={className}
			style={{
				display: "flex",
				alignItems: "center",
				gap: "4px",
				overflowX: "auto",
				padding: "4px 0",
				width: "100%",
			}}
		>
			{steps.map((step, idx) => {
				const isActive = step.id === activeStepId;
				const isCompleted = step.isCompleted || step.completionPercent >= 100;

				return (
					<DenteButton
						key={step.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onSelectStep?.(step.id)}
						disabled={!onSelectStep}
						className={`h-auto py-1.5 px-3 rounded-lg text-xs whitespace-nowrap shrink-0 gap-1.5 ${
							isActive ? "font-bold" : "font-medium"
						}`}
						style={{
							border: isActive
								? "1px solid var(--teal-border)"
								: "1px solid var(--line)",
							background: isActive
								? "var(--teal-surface)"
								: isCompleted
									? "rgba(16, 185, 129, 0.06)"
									: "var(--paper)",
							color: isActive
								? "var(--primary-text)"
								: isCompleted
									? "var(--ok-fg)"
									: "var(--ink-2)",
						}}
					>
						<span
							style={{
								width: "16px",
								height: "16px",
								borderRadius: "50%",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								fontSize: "10px",
								fontWeight: 700,
								background: isCompleted
									? "var(--ok-fg)"
									: isActive
										? "var(--primary)"
										: "var(--paper-strong)",
								color: isCompleted || isActive ? "var(--primary-fg)" : "var(--ink-2)",
							}}
						>
							{isCompleted ? <Check size={10} strokeWidth={3} /> : idx + 1}
						</span>
						<span>{step.shortTitleRu}</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
