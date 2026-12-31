import React from "react";
import { DenteButton } from "../../ui";
import type { CrownMaterial, Tooth46LayerFlags } from "./tooth46Types";

const CROWN_MATS: readonly [CrownMaterial, string][] = [
	["zirconia", "Цирконий"],
	["pfm", "PFM"],
	["emax", "Пресс-керамика"],
	["gold", "Золото"],
	["metal", "Металл"],
	["pmma", "PMMA"],
];

export interface Tooth46ProstheticBarProps {
	layers: Tooth46LayerFlags;
	onChangeCrownMaterial?: ((mat: CrownMaterial) => void) | undefined;
	onToggleCondition?: ((type: "composite" | "crown") => void) | undefined;
}

export const Tooth46ProstheticBar: React.FC<Tooth46ProstheticBarProps> = ({
	layers,
	onChangeCrownMaterial,
	onToggleCondition,
}) => {
	if (!layers.zirconiaCrown && !layers.composite) return null;

	return (
		<div className="flex items-center gap-2 pt-1 border-t border-current/10 text-xs overflow-x-auto scrollbar-none touch-pan-x [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent_100%)] md:[mask-image:none]">
			{layers.zirconiaCrown && (
				<div className="flex items-center gap-1 shrink-0">
					<span className="font-semibold text-muted-foreground mr-1">
						Материал:
					</span>
					{CROWN_MATS.map(([mat, name]) => (
						<DenteButton
							key={mat}
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={layers.crownMaterial === mat}
							onClick={() => onChangeCrownMaterial?.(mat)}
							className={
								layers.crownMaterial === mat
									? "!bg-[var(--warn-bg)] !text-[var(--warn-fg)] !border-[var(--warn-fg)] font-semibold"
									: ""
							}
						>
							{name}
						</DenteButton>
					))}
					<DenteButton
						type="button"
						variant={layers.crownCondition === "defective" ? "destructive" : "secondary"}
						size="sm"
						onClick={() => onToggleCondition?.("crown")}
						className={
							layers.crownCondition === "defective"
								? "ml-1.5"
								: "!bg-[var(--ok-bg)] !text-[var(--ok-fg)] !border-[var(--ok-border)] ml-1.5"
						}
					>
						{layers.crownCondition === "defective"
							? "Несостоятельная (скол)"
							: "Состоятельная"}
					</DenteButton>
				</div>
			)}
			{layers.composite && (
				<div className="flex items-center gap-1 shrink-0">
					<span className="font-semibold text-muted-foreground mr-1">
						Пломба:
					</span>
					<DenteButton
						type="button"
						variant={layers.compositeCondition === "defective" ? "destructive" : "secondary"}
						size="sm"
						onClick={() => onToggleCondition?.("composite")}
						className={
							layers.compositeCondition === "defective"
								? ""
								: "!bg-[var(--ok-bg)] !text-[var(--ok-fg)] !border-[var(--ok-border)]"
						}
					>
						{layers.compositeCondition === "defective"
							? "Несостоятельная (вторичный кариес)"
							: "Состоятельная"}
					</DenteButton>
				</div>
			)}
		</div>
	);
};
