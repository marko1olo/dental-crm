import React from "react";
import { DenteButton } from "../../../ui";

interface VisitSurgeryToothSelectorProps {
	effectiveTooth: number | null;
	commonTeeth: readonly number[] | number[];
	onSelectTooth: (tooth: number) => void;
}

export const VisitSurgeryToothSelector: React.FC<VisitSurgeryToothSelectorProps> = ({
	effectiveTooth,
	commonTeeth,
	onSelectTooth,
}) => {
	return (
		<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-start gap-2 flex-wrap">
			<div className="flex items-center gap-2">
				<span className="text-xs font-semibold tracking-tight text-[var(--primary-text)]">
					Выберите зуб:
				</span>
				<span className="text-sm font-semibold font-mono px-2.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)]">
					{effectiveTooth !== null ? `#${effectiveTooth}` : "—"}
				</span>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				{commonTeeth.map((t) => (
					<DenteButton
						key={t}
						type="button"
						variant={effectiveTooth === t ? "primary" : "secondary"}
						size="sm"
						onClick={() => onSelectTooth(t)}
						className="font-mono max-md:min-h-[44px]"
						data-testid={`btn-select-tooth-${t}`}
					>
						{t}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
