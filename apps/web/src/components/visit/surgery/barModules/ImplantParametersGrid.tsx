import React from "react";
import { DenteButton } from "../../../ui";
import type { StandardImplantationParams } from "../../../surgery/surgeryCatalogData";

export interface ImplantParametersGridProps {
	readonly implantDiameter: number;
	readonly implantLength: number;
	readonly implantTorque: number;
	readonly implantCap: "fdm" | "plug" | "";
	readonly onApplyPreset: (overrides?: Partial<StandardImplantationParams>) => void;
	readonly defaultSuture?: string | undefined;
}

const IMPLANT_SIZES = [
	{ dia: 3.5, len: 10.0 },
	{ dia: 4.0, len: 10.0 },
	{ dia: 4.3, len: 11.5 },
	{ dia: 4.5, len: 10.0 },
	{ dia: 4.0, len: 11.5 },
] as const;

const STABILITY_PRESETS = [
	{ torque: 35, isq: 72, label: "35 Н/см (ISQ 72)" },
	{ torque: 45, isq: 75, label: "45 Н/см (ISQ 75)" },
] as const;

export const ImplantParametersGrid: React.FC<ImplantParametersGridProps> = ({
	implantDiameter,
	implantLength,
	implantTorque,
	implantCap,
	onApplyPreset,
	defaultSuture,
}) => {
	const clinicSuture = defaultSuture?.trim() || "";
	return (
		<>
			{/* Размер (Ø × длина) */}
			<div className="space-y-1">
				<span className="text-[11px] font-bold text-[var(--muted)]">Размер (Ø × длина):</span>
				<div className="flex items-center gap-1 flex-wrap">
					{IMPLANT_SIZES.map((sz) => (
						<DenteButton
							key={`${sz.dia}-${sz.len}`}
							type="button"
							variant={implantDiameter === sz.dia && implantLength === sz.len ? "primary" : "secondary"}
							size="sm"
							onClick={() => onApplyPreset({ diameterMm: sz.dia, lengthMm: sz.len })}
							className="font-mono max-md:min-h-[44px]"
							data-testid={`btn-implant-size-${sz.dia}-${sz.len}`}
						>
							{`Ø${sz.dia}×${sz.len}`}
						</DenteButton>
					))}
				</div>
			</div>

			{/* Торк и ISQ */}
			<div className="space-y-1">
				<span className="text-[11px] font-bold text-[var(--muted)]">Стабильность:</span>
				<div className="flex items-center gap-1 flex-wrap">
					{STABILITY_PRESETS.map((st) => (
						<DenteButton
							key={st.torque}
							type="button"
							variant={implantTorque === st.torque ? "primary" : "secondary"}
							size="sm"
							onClick={() => onApplyPreset({ torqueNcm: st.torque, isq: st.isq })}
							className="max-md:min-h-[44px]"
							data-testid={`btn-implant-torque-${st.torque}`}
						>
							{st.label}
						</DenteButton>
					))}
				</div>
			</div>

			{/* Заглушка / Швы */}
			<div className="space-y-1">
				<span className="text-[11px] font-bold text-[var(--muted)]">Формирователь и швы:</span>
				<div className="flex items-center gap-1 flex-wrap">
					<DenteButton
						type="button"
						variant={implantCap === "fdm" ? "primary" : "secondary"}
						size="sm"
						aria-pressed={implantCap === "fdm"}
						onClick={() => onApplyPreset({ capType: "fdm", ...(clinicSuture ? { sutureMaterial: clinicSuture } : {}) })}
						className="max-md:min-h-[44px]"
						data-testid="btn-implant-cap-fdm"
					>
						{clinicSuture ? `ФДМ · ${clinicSuture}` : "ФДМ"}
					</DenteButton>
					<DenteButton
						type="button"
						variant={implantCap === "plug" ? "primary" : "secondary"}
						size="sm"
						aria-pressed={implantCap === "plug"}
						onClick={() => onApplyPreset({ capType: "plug", ...(clinicSuture ? { sutureMaterial: clinicSuture } : {}) })}
						className="max-md:min-h-[44px]"
						data-testid="btn-implant-cap-plug"
					>
						{clinicSuture ? `Заглушка · ${clinicSuture}` : "Заглушка"}
					</DenteButton>
				</div>
			</div>
		</>
	);
};
