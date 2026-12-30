import React from "react";
import { Check, Wind } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { PediatricSedationState } from "./types";
import { PediatricSedationControls } from "./PediatricSedationControls";

export interface PediatricSedationProtocolProps {
	readonly sedation: PediatricSedationState;
	readonly onSedationChange: (next: PediatricSedationState) => void;
}

export const PediatricSedationProtocol: React.FC<PediatricSedationProtocolProps> = ({
	sedation,
	onSedationChange,
}) => {
	const handleToggleEnabled = () => {
		onSedationChange({
			...sedation,
			enabled: !sedation.enabled,
		});
	};

	return (
		<div className="mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
			<div className="mb-2 flex items-center justify-between">
				<div className="flex items-center gap-2">
					<Wind className="h-4 w-4 text-[var(--primary-text)]" />
					<span className="text-xs font-semibold text-[var(--ink)]">
						Протокол седации ЗАКС (N2O / O2):
					</span>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleToggleEnabled}
					leftIcon={sedation.enabled ? <Check className="h-3.5 w-3.5" /> : undefined}
					className={`${
						sedation.enabled
							? "border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
					}`}
					data-testid="pediatric-sedation-toggle-btn"
				>
					{sedation.enabled ? "Седация активна" : "Без седации (включить ЗАКС)"}
				</DenteButton>
			</div>

			{sedation.enabled && (
				<PediatricSedationControls sedation={sedation} onSedationChange={onSedationChange} />
			)}
		</div>
	);
};
