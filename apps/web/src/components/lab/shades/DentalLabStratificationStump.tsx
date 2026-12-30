import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { SHADE_SWATCH_MAP, STUMP_NATURAL_DIE_SHADES } from "../labMath";

export function DentalLabStratificationStump({
	shadeStump,
	setShadeStump,
}: {
	readonly shadeStump: string;
	readonly setShadeStump: (s: string) => void;
}) {
	return (
		<div className="space-y-1.5" data-testid="stump-shade-container">
			<span className="text-[11px] font-semibold text-[var(--ink)] block">
				Цвет культи зуба (Natural Die ND1–ND9):
			</span>
			<div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
				{STUMP_NATURAL_DIE_SHADES.map((nd) => {
					const isSel = shadeStump === nd.id;
					const swatch = SHADE_SWATCH_MAP[nd.id];
					return (
						<DenteButton
							key={nd.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setShadeStump(isSel ? "" : nd.id)}
							data-testid={`stump-shade-${nd.id}`}
							className={`min-h-[32px] p-1.5 justify-between gap-1 text-[11px] ${
								isSel
									? "border-[var(--primary)] bg-[var(--teal-soft)] font-bold text-[var(--primary-text)]"
									: ""
							}`}
						>
							<div
								className="w-2.5 h-2.5 rounded-full border border-slate-400 shrink-0"
								style={{ backgroundColor: swatch?.bg || "#ebdcc9" }}
							/>
							<span className="truncate">{nd.id}</span>
							{isSel && <Check size={11} className="text-[var(--primary-text)] shrink-0" />}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
