import React from "react";
import { getToothStroke } from "../../toothNaturalPalette";
import { Tooth11ShaderDefs } from "./Tooth11ShaderDefs";
import { Tooth11Roots } from "./Tooth11Roots";
import { Tooth11EnamelCrown } from "./Tooth11EnamelCrown";
import { Tooth11EndoCanals } from "./Tooth11EndoCanals";
import { Tooth11CariesOverlay } from "./Tooth11CariesOverlay";
import { Tooth11RestorationOverlay } from "./Tooth11RestorationOverlay";
import { Tooth11PeriapicalArea } from "./Tooth11PeriapicalArea";
import { ToothStatusBadge } from "../../ToothStatusBadge";
import { ToothUpperSurgeryOverlay } from "../../ToothUpperSurgeryOverlay";
import { useClinicLocale } from "../../../../../i18n/ClinicLocaleContext";
import { resolveToothAnatomicalAriaLabel, ToothNumberContext } from "../../OdontogramSharedDefsContext";
import { TOOTH11_GEOMETRY } from "./tooth11GeometryConstants";
import { DEFAULT_TOOTH46_LAYERS, type Tooth46ContainerProps } from "../../tooth46Types";

export interface Tooth11ContainerProps extends Tooth46ContainerProps {
	toothNumber?: number | undefined;
	isFlipped?: boolean | undefined;
}

/**
 * Master SVG Component for Upper Central Incisor 11 (Wheeler Ch. 6).
 * Features: Symmetrical conical root (apex Y=12.5), 50px aesthetic crown, strict 90° mesio-incisal midline corner.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth11Container: React.FC<Tooth11ContainerProps> = ({
	isDark = false,
	zoom = 1,
	layers = DEFAULT_TOOTH46_LAYERS,
	presetId,
	className,
	style,
	badgeRadius,
	badgeCy,
	showBadge = true,
	toothNumber = 11,
	isFlipped: isFlippedProp,
}) => {
	const { t, formatTooth } = useClinicLocale();
	const a = { ...DEFAULT_TOOTH46_LAYERS, ...layers };
	if (showBadge === false) a.showBadge = false;
	const num = toothNumber ?? 11;
	const isFlipped = isFlippedProp ?? (num >= 21 && num <= 38);
	const stroke = getToothStroke(isDark);
	const isEndo = Boolean(a.canals || a.pulp);
	const noCrown = Boolean(a.implant && (a.implantStage === "pure" || a.implantStage === "healing_abutment"));
	const r = badgeRadius ?? 8.5;
	const isUpper = num < 30 || (num >= 50 && num < 70);
	const cy = badgeCy ?? (isUpper ? (r > 10 ? 16.0 : 14.0) : (r > 14 ? 194.5 : (r > 10 ? 176.0 : 160.0)));
	const baseHeight = 218;
	const viewBox = "0 0 100 218";

	return (
		<ToothNumberContext.Provider value={num}>
			<svg
				viewBox={viewBox}
				width={100 * zoom}
				height={baseHeight * zoom}
				{...(className ? { className } : {})}
				style={{ display: "block", overflow: "visible", ...(style ?? {}) }}
				aria-label={resolveToothAnatomicalAriaLabel(t, formatTooth(num))}
				role="img"
			>
				<Tooth11ShaderDefs toothNumber={num} />
				<g transform={isFlipped ? "translate(100, 32) scale(-1, 1)" : "translate(0, 32)"}>
					<Tooth11PeriapicalArea condition={a.periapicalCondition} isDark={isDark} />
					{a.roots && !a.implant && (
						<Tooth11Roots showGrooves={a.grooves ?? true} showCej={a.cej ?? true} isEndo={isEndo} isDark={isDark} />
					)}
					{a.implant && <ToothUpperSurgeryOverlay showImplant implantStage={a.implantStage} isDark={isDark} />}
					{a.crown && !a.zirconiaCrown && !noCrown && (
						<Tooth11EnamelCrown
							stroke={stroke}
							crownOpacity={isEndo ? "0.85" : "1.0"}
							showCusps={a.cusps ?? true}
							showFissures={a.fissures ?? true}
							showAbfraction={Boolean(a.abfraction)}
							isDark={isDark}
						/>
					)}
					{isEndo && !a.implant && (
						<Tooth11EndoCanals
							showPulp={Boolean(a.pulp ?? true)}
							showCanals={Boolean(a.canals ?? true)}
							showGuttaPercha={Boolean(a.guttaPercha)}
							canalCondition={a.canalCondition ?? "vital"}
							isDark={isDark}
						/>
					)}
					{a.caries && !noCrown && (
						<Tooth11CariesOverlay
							cariesType={a.cariesType ?? "class3"}
							cariesDepth={a.cariesDepth ?? "media"}
							cariesSurface={a.cariesSurface}
							chronicity={a.cariesChronicity}
							isDark={isDark}
						/>
					)}
					{(a.composite || a.fiberPost || a.coreBuildUp || a.postCore || a.zirconiaCrown) && (
						<Tooth11RestorationOverlay
							showComposite={Boolean(a.composite)}
							showPost={Boolean(a.postCore || a.fiberPost)}
							showCore={Boolean(a.postCore || a.coreBuildUp)}
							showCrown={Boolean(a.zirconiaCrown)}
							crownMaterial={a.crownMaterial}
							crownCondition={a.crownCondition}
							isDark={isDark}
						/>
					)}
					{a.implant && a.implantStage === "crown_screw" && (
						<ToothUpperSurgeryOverlay showImplant implantStage="crown_screw" renderScrewAccessOnly isDark={isDark} />
					)}
					{a.missing && <ToothUpperSurgeryOverlay showMissing isDark={isDark} />}
				</g>
				{a.showBadge !== false && (
					<ToothStatusBadge presetId={presetId} layers={a} isDark={isDark} cx={50} cy={cy} r={r} toothNumber={num} />
				)}
			</svg>
		</ToothNumberContext.Provider>
	);
};
