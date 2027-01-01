import React from "react";
import { getToothStroke } from "../../toothNaturalPalette";
import { Tooth42CariesOverlay } from "./Tooth42CariesOverlay";
import { Tooth46InlayOnlayOverlay } from "../../Tooth46InlayOnlayOverlay";
import { Tooth46PathologyOverlay } from "../../Tooth46PathologyOverlay";
import { ToothAdaptivePeriapicalArea } from "../../ToothAdaptivePeriapicalArea";
import { Tooth46ShaderDefs } from "../../Tooth46ShaderDefs";
import { Tooth46SurgeryOverlay } from "../../Tooth46SurgeryOverlay";
import { ToothStatusBadge } from "../../ToothStatusBadge";
import { useClinicLocale } from "../../../../../i18n/ClinicLocaleContext";
import { resolveToothAnatomicalAriaLabel, ToothNumberContext } from "../../OdontogramSharedDefsContext";
import { DEFAULT_TOOTH46_LAYERS, type Tooth46ContainerProps } from "../../tooth46Types";
import { Tooth42EnamelCrown } from "./Tooth42EnamelCrown";
import { Tooth42EndoCanals } from "./Tooth42EndoCanals";
import { Tooth42RestorationOverlay } from "./Tooth42RestorationOverlay";
import { Tooth42Roots } from "./Tooth42Roots";
import { TOOTH42_GEOMETRY } from "./tooth42Geometry";

export const Tooth42Container: React.FC<Tooth46ContainerProps> = ({
	isDark = false, zoom = 1, layers = DEFAULT_TOOTH46_LAYERS,
	presetId, className, style, badgeRadius = 14, badgeCy, showBadge = true,
	toothNumber, isFlipped: isFlippedProp,
}) => {
	const { t, formatTooth } = useClinicLocale();
	const a = { ...DEFAULT_TOOTH46_LAYERS, ...layers };
	if (showBadge === false) a.showBadge = false;
	const num = toothNumber ?? 42;
	const isFlipped = isFlippedProp ?? (num >= 21 && num <= 38);
	const stroke = getToothStroke(isDark);
	const isEndo = Boolean(a.canals || a.pulp);
	const noCrown = Boolean(a.implant && (a.implantStage === "pure" || a.implantStage === "healing_abutment"));
	const cariesType = layers.cariesType && layers.cariesType !== "class1" ? layers.cariesType : "class3";
	const cariesDepth = layers.cariesDepth ?? "media";
	a.cariesType = cariesType; a.cariesDepth = cariesDepth;
	const isDestruct = Boolean(a.caries && cariesDepth === "destructive");
	const r = badgeRadius ?? 14;
	const isUpper = num < 30 || (num >= 50 && num < 70);
	const cy = badgeCy ?? (isUpper ? (r > 10 ? 24.0 : 20.0) : (r > 14 ? 194.5 : (r > 10 ? 176.0 : 160.0)));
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
				<Tooth46ShaderDefs toothNumber={num} />
				<g transform={isFlipped ? "translate(100, 0) scale(-1, 1)" : undefined}>
					<ToothAdaptivePeriapicalArea
						toothId={String(num)}
						apices={TOOTH42_GEOMETRY.apices}
						condition={a.periapicalCondition}
						halo={a.periapicalHalo}
						isDark={isDark}
					/>
					{a.roots && !a.implant && (
						<Tooth42Roots showGrooves={a.grooves ?? true} showCej={a.cej ?? true} isEndo={isEndo} isDark={isDark} />
					)}
					{a.implant && <Tooth46SurgeryOverlay showImplant implantStage={a.implantStage} isDark={isDark} />}
					{a.crown && !noCrown && (
						<Tooth42EnamelCrown
							stroke={stroke}
							crownOpacity="1.0"
							showCusps={a.cusps ?? true}
							showFissures={a.fissures ?? true}
							showAbfraction={Boolean(a.abfraction)}
							isDark={isDark}
							destructive={isDestruct}
							cariesType={cariesType}
							cariesDepth={cariesDepth}
							cariesSurface={layers.cariesSurface}
						/>
					)}
					{isEndo && !a.implant && (
						<Tooth42EndoCanals
							showPulp={Boolean(a.pulp)}
							showCanals={Boolean(a.canals)}
							showGuttaPercha={Boolean(a.guttaPercha)}
							canalCondition={a.canalCondition ?? "vital"}
							isDark={isDark}
						/>
					)}
					{a.caries && !a.zirconiaCrown && (
						<Tooth42CariesOverlay
							cariesType={cariesType}
							chronicity={a.cariesChronicity}
							cariesDepth={cariesDepth}
							cariesSurface={layers.cariesSurface}
							isDark={isDark}
						/>
					)}
					{a.inlayOnlay && !a.zirconiaCrown && <Tooth46InlayOnlayOverlay type={a.inlayOnlay} isDark={isDark} />}
					{(a.composite || a.fiberPost || a.coreBuildUp || a.postCore || a.zirconiaCrown) && (
						<Tooth42RestorationOverlay
							showComposite={Boolean(a.composite)}
							showPost={Boolean(a.postCore || a.fiberPost)}
							showCore={Boolean(a.postCore || a.coreBuildUp)}
							showZirconiaCrown={Boolean(a.zirconiaCrown)}
							crownMaterial={a.crownMaterial ?? "zirconia"}
							compositeCondition={a.compositeCondition ?? "adequate"} crownCondition={a.crownCondition ?? "adequate"}
							translucent={Boolean(a.zirconiaCrown && (isEndo || a.postCore || a.implant))} isDark={isDark} isImplant={Boolean(a.implant)}
						/>
					)}
					{a.implant && a.implantStage === "crown_screw" && (
						<Tooth46SurgeryOverlay showImplant implantStage="crown_screw" renderScrewAccessOnly isDark={isDark} />
					)}
					<Tooth46PathologyOverlay
						showAbfraction={Boolean(a.abfraction)}
						showCalculus={Boolean(a.calculus)} showCrack={Boolean(a.crack)} resorcinolFormalin={Boolean(a.resorcinolFormalin)}
						calciumHydroxide={Boolean(a.calciumHydroxide)} attrition={Boolean(a.attrition)}
						rootPerforation={Boolean(a.rootPerforation)} canalLedge={Boolean(a.canalLedge)} rootFracture={Boolean(a.rootFracture)}
						isDark={isDark}
					/>
					{a.missing && <Tooth46SurgeryOverlay showMissing />}
				</g>
				{a.showBadge !== false && <ToothStatusBadge presetId={presetId} layers={a} r={r} cy={cy} toothNumber={num} />}
			</svg>
		</ToothNumberContext.Provider>
	);
};
