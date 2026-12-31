import React from "react";
import { Check, Sliders, X } from "lucide-react";
import { CBCT_HOUNSFIELD_PRESETS, type HounsfieldPreset } from "./cbctMprMath";
import { DenteButton } from "../ui";

export interface CbctHuFlyoutProps {
	readonly activePresetId?: string;
	readonly onSelectPreset: (presetId: string) => void;
	readonly onClose: () => void;
}

export const CbctHuFlyout: React.FC<CbctHuFlyoutProps> = ({
	activePresetId,
	onSelectPreset,
	onClose,
}) => {
	return (
		<div
			role="dialog"
			aria-label="Клинические пресеты плотности HU"
			data-testid="cbct-hu-flyout"
			className="absolute left-full ml-2 top-0 max-sm:top-auto max-sm:bottom-0 z-50 w-72 bg-[var(--palette-graphite-950)] border border-[var(--line)] shadow-2xl rounded-xl p-3 text-[var(--palette-graphite-100)] max-sm:max-h-[calc(100vh-120px)] max-sm:overflow-y-auto"
		>
			<div className="flex items-center justify-between pb-2 border-b border-zinc-800 mb-2">
				<div className="flex items-center gap-1.5">
					<Sliders className="w-4 h-4 text-cyan-400" />
					<span className="text-xs font-bold text-zinc-100">
						Пресеты контраста (HU)
					</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-7 h-7 min-h-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] px-0 text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"
					aria-label="Закрыть меню"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>

			<div className="space-y-1">
				{CBCT_HOUNSFIELD_PRESETS.map((p: HounsfieldPreset) => {
					const isActive = activePresetId === p.id;
					return (
						<DenteButton
							key={p.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onSelectPreset(p.id)}
							className={`w-full h-auto px-2.5 py-1.5 max-md:py-2 text-left justify-between gap-2 ${
								isActive
									? "bg-[var(--palette-graphite-800)] text-[var(--palette-teal-300)] border-[var(--palette-teal-400)]/60 shadow-xs"
									: "bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)] border-[var(--line)]"
							}`}
							data-testid={`cbct-hu-preset-option-${p.id}`}
							rightIcon={isActive ? <Check className="w-4 h-4 text-cyan-400 shrink-0" /> : undefined}
						>
							<span className="flex flex-col min-w-0 font-normal">
								<span className="text-xs font-semibold truncate text-zinc-100">
									{p.label}
								</span>
								<span className="text-[10px] text-zinc-400 font-mono truncate">
									W: {p.windowWidth} / L: {p.windowLevel}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
