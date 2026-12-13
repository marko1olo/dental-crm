import React from "react";
import { Tooth46CrownDefects } from "./Tooth46CrownDefects";
import {
	getCrownFill,
	getCrownFissureStroke,
	getCrownStroke,
	getCuspSlopeColors,
	getGlazeStroke,
} from "./Tooth46CrownMaps";
import { TOOTH46_RESTORATION_GEOMETRY } from "./Tooth46RestorationGeometry";
import type { CrownMaterial, RestorationCondition } from "./tooth46Types";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "./OdontogramSharedDefsContext";

export interface Tooth46CrownOverlayProps {
	material?: CrownMaterial;
	condition?: RestorationCondition;
	translucent?: boolean;
	isDark?: boolean;
	isImplant?: boolean;
	className?: string;
}

export const Tooth46CrownOverlay: React.FC<Tooth46CrownOverlayProps> = ({
	material = "zirconia",
	condition = "adequate",
	translucent = false,
	isDark = false,
	isImplant = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 46;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const r = TOOTH46_RESTORATION_GEOMETRY;
	const stroke = getCrownStroke(material, isDark);
	const fissureColor = getCrownFissureStroke(material, isDark);
	const glazeStroke = getGlazeStroke(material, isDark);
	const slopes = getCuspSlopeColors(material, prefix, isDark);
	const shell = isImplant ? r.implantCrownShell : r.zirconiaCrownShell;
	const shoulder = isImplant
		? r.implantCervicalShoulder
		: r.zirconiaCervicalShoulder;
	const pfmCollar = isImplant ? r.implantPfmMetalCollar : r.pfmMetalCollar;
	const equator = isImplant
		? r.implantEquatorHighlight
		: r.crownEquatorHighlight;
	const shellClipId = sid(`tooth${tNum}-crown-shell-clip`);

	return (
		<g
			id={sid(`tooth${tNum}-zirconia-crown`)}
			data-crown-material={material}
			data-crown-condition={condition}
			data-implant-crown={isImplant ? "true" : undefined}
			className={className}
		>
			<clipPath id={shellClipId}>
				<path d={shell} />
			</clipPath>
			<path
				id={sid(`tooth${tNum}-crown-shell`)}
				d={shell}
				fill={getCrownFill(material, prefix, isDark)}
				fillOpacity={translucent ? "0.62" : undefined}
				stroke={stroke}
				strokeWidth="0.8"
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			<g clipPath={`url(#${shellClipId})`}>
				<path
					d={shell}
					fill={`url(#${sid(isDark ? "dente-proximal-contour-dark" : "dente-proximal-contour")})`}
					pointerEvents="none"
				/>
				{material === "pfm" && (
					<path d={pfmCollar} fill={`url(#${sid("dente-pfm-metal-collar")})`} stroke="none" />
				)}
				{(material === "zirconia" || material === "emax") && (
					<path d={shoulder} fill={`url(#${sid("dente-zirconia-chamfer")})`} stroke="none" />
				)}
				{r.zirconiaCuspSlopes.map((s) => (
					<path
						key={`slope-${s.id}`}
						id={sid(`tooth${tNum}-cusp-slope-${s.id}`)}
						d={s.d}
						fill={s.type === "highlight" ? slopes.highlight : slopes.shadow}
						stroke="none"
					/>
				))}
				{r.zirconiaMilledFissures.map((f) => (
					<path
						key={`mf-${f.id}`}
						d={f.d}
						fill="none"
						stroke={fissureColor}
						strokeWidth="0.55"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
				))}
				{material !== "pmma" &&
					r.zirconiaSpecularRidges.map((g) => (
						<path
							key={`glaze-${g.id}`}
							id={sid(`tooth${tNum}-glaze-${g.id}`)}
							d={g.d}
							fill="none"
							stroke={glazeStroke}
							strokeWidth="0.7"
							strokeLinecap="round"
							vectorEffect="non-scaling-stroke"
							opacity={isDark ? "0.55" : material === "emax" ? "0.95" : "0.85"}
						/>
					))}
				<path
					d={equator}
					fill="none"
					stroke={glazeStroke}
					strokeWidth="0.6"
					opacity={isDark ? "0.24" : "0.35"}
					strokeLinecap="round"
					vectorEffect="non-scaling-stroke"
				/>
			</g>
			{condition === "defective" && (
				<Tooth46CrownDefects material={material} isDark={isDark} />
			)}
		</g>
	);
};
