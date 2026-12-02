import React from "react";
import { DenteButton } from "../../ui/index.js";
import { ToothShadeGuide } from "../../icons/DentalIcons";
import { SHADE_SWATCH_MAP } from "../labShadesData";
import type { ShadeSystemKey } from "./dentalLabShadePickerTypes";

export interface DentalLabShadeHeaderProps {
	readonly currentSystem: ShadeSystemKey;
	readonly onSystemChange: (
		sys: ShadeSystemKey,
	) => void;
	readonly selectedShade: string;
	readonly selectedStumpShade?: string | null | undefined;
	readonly showBleachTab?: boolean | undefined;
}

export function DentalLabShadeHeader({
	currentSystem,
	onSystemChange,
	selectedShade,
	selectedStumpShade,
	showBleachTab,
}: DentalLabShadeHeaderProps) {
	const currentSwatch = SHADE_SWATCH_MAP[selectedShade];

	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<div className="flex items-center gap-2 flex-wrap min-w-0">
				<ToothShadeGuide
					size={16}
					className="text-[var(--primary)] shrink-0"
				/>
				<span className="text-xs font-bold text-[var(--ink)] shrink-0">
					Шкала VITA:
				</span>
				<div className="dente-segmented-bar inline-flex items-center shrink-0 overflow-x-auto max-w-full scrollbar-none">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSystemChange("classical")}
						data-active={currentSystem === "classical" ? "true" : "false"}
						className={`dente-segmented-item min-h-[44px] sm:min-h-[36px] ${currentSystem === "classical" ? "active" : ""}`}
						data-testid="shade-system-classical-btn"
					>
						<span data-testid="vita-classical-tab">VITA Classical</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSystemChange("3d_master")}
						data-active={currentSystem === "3d_master" ? "true" : "false"}
						className={`dente-segmented-item min-h-[44px] sm:min-h-[36px] ${currentSystem === "3d_master" ? "active" : ""}`}
						data-testid="shade-system-3dmaster-btn"
					>
						<span data-testid="vita-3d-master-tab">VITA 3D-Master</span>
					</DenteButton>
					{showBleachTab && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSystemChange("bleach")}
							data-active={currentSystem === "bleach" ? "true" : "false"}
							className={`dente-segmented-item min-h-[44px] sm:min-h-[36px] ${currentSystem === "bleach" ? "active" : ""}`}
							data-testid="shade-system-bleach-btn"
						>
							<span data-testid="vita-bleach-tab">Bleach</span>
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSystemChange("stump")}
						data-active={currentSystem === "stump" ? "true" : "false"}
						className={`dente-segmented-item min-h-[44px] sm:min-h-[36px] ${currentSystem === "stump" ? "active" : ""}`}
						data-testid="vita-stump-tab"
					>
						Культя (ND)
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSystemChange("chromascop")}
						data-active={currentSystem === "chromascop" ? "true" : "false"}
						className={`dente-segmented-item min-h-[44px] sm:min-h-[36px] ${currentSystem === "chromascop" ? "active" : ""}`}
						data-testid="shade-system-chromascop-btn"
					>
						<span data-testid="chromascop-tab">Chromascop</span>
					</DenteButton>
				</div>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				<span className="text-xs text-[var(--muted,#64748b)] font-medium">
					Выбранный оттенок:
				</span>
				<span className="text-xs font-mono font-bold px-2.5 py-1 rounded-md bg-[var(--primary)] text-white shadow-xs inline-flex items-center gap-1.5">
					{currentSwatch && (
						<span
							className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
							style={{ backgroundColor: currentSwatch.bg }}
							aria-hidden="true"
						/>
					)}
					<span>{selectedShade || "—"}</span>
				</span>
				{selectedStumpShade && (
					<span
						className="text-xs font-mono font-bold px-2 py-1 rounded-md border border-[var(--line,#cbd5e1)] bg-[var(--paper,#ffffff)] text-[var(--ink,#0f172a)] shadow-xs inline-flex items-center gap-1.5"
						title={`Культя зуба: ${selectedStumpShade}`}
						data-testid="selected-stump-shade-header-chip"
					>
						<span className="text-[10px] text-[var(--muted,#64748b)]">Культя:</span>
						<span>{selectedStumpShade}</span>
					</span>
				)}
			</div>
		</div>
	);
}
