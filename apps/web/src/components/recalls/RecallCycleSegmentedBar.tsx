import type React from "react";
import { DenteButton } from "../ui/DenteButton";
import type { RecallCycleType } from "./patientRecallEngine";
import { RECALL_CYCLE_PRESETS } from "./recallsCatalogData";

export interface RecallCycleSegmentedBarProps {
	readonly selectedCycle: RecallCycleType | "all";
	readonly onSelectedCycleChange: (cycle: RecallCycleType | "all") => void;
	readonly countsByCycle?: Partial<Record<RecallCycleType | "all", number>> | undefined;
}

export const RecallCycleSegmentedBar: React.FC<RecallCycleSegmentedBarProps> = ({
	selectedCycle,
	onSelectedCycleChange,
	countsByCycle,
}) => {
	const handleClick = (presetId: RecallCycleType | "all") => {
		if (presetId === "all") {
			onSelectedCycleChange("all");
		} else {
			onSelectedCycleChange(selectedCycle === presetId ? "all" : presetId);
		}
	};

	return (
		<div
			className="recall-solo-presets"
			role="group"
			aria-label="Быстрый фильтр циклов возврата"
		>
			{RECALL_CYCLE_PRESETS.map((p) => {
				const Icon = p.icon;
				const count = p.getCountKey(countsByCycle);
				const isActive = selectedCycle === p.id;
				return (
					<DenteButton
						key={p.id}
						variant="secondary"
						size="sm"
						data-testid={p.testId}
						leftIcon={Icon ? <Icon size={15} /> : undefined}
						className={`recall-preset-btn shrink-0 whitespace-nowrap max-md:[&.dente-ui-btn]:px-2.5 max-md:[&.dente-ui-btn]:text-xs max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:rounded-lg ${isActive ? "active" : ""}`}
						onClick={() => handleClick(p.id)}
						title={p.title}
					>
						<span>{p.labelShort}</span>
						{typeof count === "number" && count > 0 && (
							<span className="recall-chip-badge ml-1.5">{count}</span>
						)}
					</DenteButton>
				);
			})}
		</div>
	);
};
