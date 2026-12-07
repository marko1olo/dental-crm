import React from "react";
import type { ImplantBrandKey } from "../../../../implantSafetyEngine";
import { IMPLANT_BRANDS } from "./implantWorkspaceTypes";
import { DenteButton } from "../../../../../ui";

export interface ImplantBrandSelectorProps {
	readonly selectedBrand: string;
	readonly onSelectBrand?: ((brand: ImplantBrandKey) => void) | undefined;
	readonly articleNumber: string;
}

export const ImplantBrandSelector: React.FC<ImplantBrandSelectorProps> = ({
	selectedBrand, onSelectBrand,
}) => {
	return (
		<div className="flex flex-col gap-1.5" data-testid="cbct-selected-implant-card">
			<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)]">
				<span>Система имплантатов:</span>
			</div>
			<div className="flex flex-wrap sm:grid sm:grid-cols-5 gap-1.5">
				{IMPLANT_BRANDS.map((b) => {
					const isActive = selectedBrand === b.key;
					return (
						<DenteButton
							key={b.key}
							variant="secondary"
							size="sm"
							onClick={() => onSelectBrand?.(b.key)}
							style={
								isActive
									? {
										paddingInline: 10,
										backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)",
										color: "var(--primary)",
										borderColor: "var(--primary)",
									}
									: { paddingInline: 10 }
							}
							className={`min-h-[44px] sm:min-h-0 flex-auto sm:flex-none text-xs font-semibold ${
								isActive
									? "font-bold shadow-xs"
									: "bg-[var(--paper-soft)] text-[var(--ink)] hover:bg-[var(--paper)]"
							}`}
							data-testid={`cbct-implant-brand-${b.key}`}
						>
							{b.label}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
