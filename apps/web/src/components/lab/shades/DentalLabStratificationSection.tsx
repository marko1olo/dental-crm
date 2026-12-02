import { Layers, Sliders, Sparkles } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";
import { getStratificationPreset } from "../labMath";
import { DentalLabStratificationDropdowns } from "./DentalLabStratificationDropdowns";
import { DentalLabStratificationStump } from "./DentalLabStratificationStump";
import { DentalLabTranslucencyPicker } from "./DentalLabTranslucencyPicker";

export interface DentalLabStratificationSectionProps {
	readonly currentPrimaryShade: string;
	readonly shadeCervical: string;
	readonly setShadeCervical: (s: string) => void;
	readonly shadeBody: string;
	readonly setShadeBody: (s: string) => void;
	readonly shadeIncisal: string;
	readonly setShadeIncisal: (s: string) => void;
	readonly shadeStump: string;
	readonly setShadeStump: (s: string) => void;
	readonly translucency: string;
	readonly setTranslucency: (t: string) => void;
}

export const DentalLabStratificationSection: React.FC<
	DentalLabStratificationSectionProps
> = ({
	currentPrimaryShade,
	shadeCervical,
	setShadeCervical,
	shadeBody,
	setShadeBody,
	shadeIncisal,
	setShadeIncisal,
	shadeStump,
	setShadeStump,
	translucency,
	setTranslucency,
}) => {
	const applyPreset = (
		mode: "natural" | "monochrome" | "youth_translucent",
	) => {
		const preset = getStratificationPreset(currentPrimaryShade, mode);
		setShadeCervical(preset.cervical);
		setShadeBody(preset.body);
		setShadeIncisal(preset.incisal);
	};

	return (
		<div
			className="space-y-3.5 p-3.5 rounded-xl border border-[var(--line,#cbd5e1)] bg-[var(--paper-soft,#f8fafc)] shadow-2xs"
			data-testid="3zone-stratification-container"
		>
			<div className="flex items-center justify-between flex-wrap gap-2">
				<span className="text-xs font-bold text-[var(--ink,#0f172a)]">
					3-Зонная стратификация: Cervical / Body / Incisal / Культя ND1–ND9
				</span>
				<div className="flex items-center gap-1.5 flex-wrap">
					{[
						{ mode: "natural" as const, label: "Градиент", icon: Sparkles },
						{ mode: "monochrome" as const, label: "Монохром", icon: Layers },
						{
							mode: "youth_translucent" as const,
							label: "Прозрачный край",
							icon: Sliders,
						},
					].map((b) => (
						<DenteButton
							key={b.mode}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => applyPreset(b.mode)}
							className="min-h-[28px] max-sm:min-h-[44px] max-sm:min-w-[44px] text-[11px] font-bold"
							leftIcon={<b.icon className="w-3 h-3 text-[var(--primary)]" />}
						>
							{b.label}
						</DenteButton>
					))}
				</div>
			</div>

			<DentalLabStratificationDropdowns
				shadeCervical={shadeCervical}
				setShadeCervical={setShadeCervical}
				shadeBody={shadeBody}
				setShadeBody={setShadeBody}
				shadeIncisal={shadeIncisal}
				setShadeIncisal={setShadeIncisal}
			/>
			<DentalLabStratificationStump
				shadeStump={shadeStump}
				setShadeStump={setShadeStump}
			/>
			<DentalLabTranslucencyPicker
				translucency={translucency}
				setTranslucency={setTranslucency}
			/>
		</div>
	);
};
