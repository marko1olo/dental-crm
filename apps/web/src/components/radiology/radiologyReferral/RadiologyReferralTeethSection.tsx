import React from "react";
import { ADULT_FDI_TEETH } from "../radiologyMath.js";
import { TOOTH_ZONE_PRESETS } from "../radiologyReferralPrintTemplate.js";
import { DenteButton } from "../../ui";

export interface RadiologyReferralTeethSectionProps {
	selectedTeeth: string[];
	customTeethInput: string;
	onToggleTooth: (tooth: string) => void;
	onApplyZonePreset: (teeth: readonly string[]) => void;
	onResetTeeth: () => void;
	onChangeCustomInput: (val: string) => void;
}

export function RadiologyReferralTeethSection({
	selectedTeeth, customTeethInput, onToggleTooth,
	onApplyZonePreset, onResetTeeth, onChangeCustomInput,
}: RadiologyReferralTeethSectionProps) {
	const renderQuadrant = (teeth: readonly string[]) =>
		teeth.map((tooth) => {
			const isSelected = selectedTeeth.includes(tooth);
			return (
				<DenteButton
					key={tooth}
					variant={isSelected ? "primary" : "secondary"}
					size="sm"
					onClick={() => onToggleTooth(tooth)}
					className={`h-7 min-h-0 min-w-[28px] px-0.5 py-0.5 text-xs font-bold ${
						isSelected
							? "shadow-md font-extrabold scale-105"
							: "hover:border-[var(--primary)]"
					}`}
				>
					{tooth}
				</DenteButton>
			);
		});

	return (
		<div>
			<div className="flex items-center justify-between mb-1.5">
				<span className="text-xs font-bold text-[var(--muted)]">
					4. Локализация по формуле FDI (Зубы):
				</span>
				{selectedTeeth.length > 0 && (
					<DenteButton variant="ghost" size="sm" onClick={onResetTeeth} className="h-auto min-h-0 px-1 py-0 text-xs text-rose-500 hover:underline font-semibold">
						Сбросить выбор
					</DenteButton>
				)}
			</div>

			<div className="dente-filter-chips mb-2" data-testid="referral-zone-chips">
				{TOOTH_ZONE_PRESETS.map((preset) => {
					const isCurrent = preset.teeth.length === selectedTeeth.length && preset.teeth.every((t) => selectedTeeth.includes(t));
					return (
						<DenteButton
							key={preset.label}
							variant="ghost"
							size="sm"
							onClick={() => onApplyZonePreset(preset.teeth)}
							className={`dente-filter-chip h-auto min-h-0 ${
								isCurrent ? "!bg-[var(--teal-soft)] !border-[var(--teal)] !text-[var(--teal-dark,var(--teal))] !font-semibold" : ""
							}`}
						>
							{preset.label}
						</DenteButton>
					);
				})}
			</div>

			<div className="p-2.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-1.5">
				<div className="flex justify-between gap-1 overflow-x-auto pb-1 scrollbar-thin">
					{renderQuadrant(ADULT_FDI_TEETH.quadrant1)}
					<div className="w-px bg-[var(--line)] mx-1" />
					{renderQuadrant(ADULT_FDI_TEETH.quadrant2)}
				</div>
				<div className="flex justify-between gap-1 overflow-x-auto pt-1 border-t border-[var(--line)] scrollbar-thin">
					{renderQuadrant(ADULT_FDI_TEETH.quadrant4)}
					<div className="w-px bg-[var(--line)] mx-1" />
					{renderQuadrant(ADULT_FDI_TEETH.quadrant3)}
				</div>
			</div>

			<div className="mt-2">
				<input
					type="text"
					value={customTeethInput}
					onChange={(e) => onChangeCustomInput(e.target.value)}
					placeholder="Область зубов: 16, 26, 36-38, Все..."
					className="w-full px-3 h-9 text-xs font-mono rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] focus:outline-none focus:border-[var(--teal)]"
				/>
			</div>
		</div>
	);
}
