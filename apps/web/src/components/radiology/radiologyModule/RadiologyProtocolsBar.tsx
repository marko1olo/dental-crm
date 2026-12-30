import React from "react";
import { Sparkles } from "lucide-react";
import { RADIOLOGY_STANDARD_PROTOCOLS, type RadiologyProtocolPreset } from "../radiologyProtocols.js";
import { DenteButton } from "../../ui";

export interface RadiologyProtocolsBarProps {
	onInsertProtocol: (preset: RadiologyProtocolPreset) => void;
	visible?: boolean | undefined;
}

export function RadiologyProtocolsBar({ onInsertProtocol, visible = true }: RadiologyProtocolsBarProps) {
	return (
		<div className={visible ? "flex items-center justify-between gap-3 px-4 sm:px-5 py-2 border-b border-[var(--line)] bg-[var(--paper-soft)]/60 text-xs shrink-0" : "hidden"}>
			<div className="flex items-center flex-wrap gap-2">
				<Sparkles className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
				<span className="font-bold text-[var(--muted)]">Протокол в карту:</span>
				<div className="dente-filter-chips flex-wrap">
					{RADIOLOGY_STANDARD_PROTOCOLS.map((proto) => (
						<DenteButton
							key={proto.id}
							variant="ghost"
							size="sm"
							onClick={() => onInsertProtocol(proto)}
							className="dente-filter-chip min-h-[28px] py-1"
							data-testid={`btn-protocol-${proto.id}`}
							title={proto.text}
						>
							{proto.shortLabel}
						</DenteButton>
					))}
				</div>
			</div>
		</div>
	);
}
