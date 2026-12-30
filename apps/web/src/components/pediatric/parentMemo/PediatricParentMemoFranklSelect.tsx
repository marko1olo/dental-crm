import React from "react";
import { type FranklRating, FRANKL_SCALE_DEFINITIONS } from "@dental/shared";
import { DenteButton } from "../../ui/DenteButton";

interface PediatricParentMemoFranklSelectProps {
	readonly frankl: FranklRating;
	readonly setFrankl: (f: FranklRating) => void;
}

export const PediatricParentMemoFranklSelect: React.FC<PediatricParentMemoFranklSelectProps> = ({
	frankl,
	setFrankl,
}) => {
	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
			<div className="text-xs font-semibold text-[var(--ink)] mb-2">
				Шкала поведения Франкла:
			</div>
			<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" data-testid="memo-frankl-selector">
				{([1, 2, 3, 4] as const).map((r) => {
					const def = FRANKL_SCALE_DEFINITIONS[r];
					const isSelected = frankl === r;
					return (
						<DenteButton
							key={r}
							variant="secondary"
							size="md"
							onClick={() => setFrankl(r)}
							className={`px-2 text-xs select-none ${
								isSelected
									? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] ring-1 ring-[var(--teal-ring)] font-semibold"
									: ""
							}`}
							data-testid={`memo-frankl-btn-${r}`}
						>
							<span>{def.symbol}</span>{" "}
							<span className="truncate">{def.labelRu}</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
