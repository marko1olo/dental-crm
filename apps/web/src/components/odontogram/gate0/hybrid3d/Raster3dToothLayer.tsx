/**
 * DENTE Dental CRM — Hybrid 3D Photorealistic Raster + SVG Clinical Layer (W57C / H-30)
 *
 * Uses the 32 licensed photorealistic WebP sprites (apps/web/public/assets/odontogram/3d-v1/t11..t48.webp, 266.3 KB):
 * - Scales every sprite STRICTLY BY HEIGHT (v = 218 * zoom / 676) while fitting SVG width to the Wheeler cell
 *   via ResizeObserver on [data-tooth-number], guaranteeing dead-level gingival margin & occlusal plane.
 * - Masks clinical overlays to the real 3D WebP alpha channel (<mask style={{ maskType: "alpha" }}>)
 * - Cuts off natural 3D roots cleanly on implants & bridge pontics; clips crown on residual roots; clips apex on resection
 * - Calibrated Dark Mode tone-mapping via safe native SVG opacity (0.9) — NEVER CSS `filter` on SVG `<g>` wrapping `<image>` (Chromium blanks 31/32 teeth)
 * - Disables SVG blur filters & mix-blend-mode under .low-spec-mode for 120 FPS on 4 GB RAM
 * - Instant Wheeler 2.0 vector (<AnatomicalTooth>) fallback for pediatric teeth (51-85), A4 print, or failed image load
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isMaxillaryTooth } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { ruRuClinical } from "../../../../i18n/dictionaries/ru-RU/clinical";
import type { ToothData } from "../../chart/types/toothRendererTypes";
import { isLowSpecFilterDisabled } from "../../chart/types/toothRendererTypes";
import { AnatomicalTooth } from "../AnatomicalTooth";
import {
	OdontogramIdPrefixContext,
	scopeOdontogramId,
	ToothNumberContext,
	useOdontogramIdPrefix,
	useOdontogramSharedDefs,
} from "../OdontogramSharedDefsContext";
import { ToothStatusBadge } from "../ToothStatusBadge";
import type { Tooth46LayerFlags } from "../tooth46Types";
import { hasOdontogram3dSpriteFailed, markOdontogram3dSpriteFailed } from "./preloadOdontogram3dSprites";
import {
	Raster3dBridgeLayer,
	Raster3dImplantOverlay,
	Raster3dPathologyOverlay,
	Raster3dPeriapicalBackLayer,
	Raster3dPerioAndGingivaOverlay,
	resolveRaster3dClinicalModel,
} from "./Raster3dPathologyOverlay";
import {
	buildBrokenRootEdgePath,
	buildCrownClipPath,
	buildMissingSocketOutlinePath,
	buildPlannedCrownOutlinePath,
	buildRootClipPath,
	getCanonicalCellWidthPx,
	getCrownDirection,
	getCrownHeightPx,
	getPrimaryApex,
	getTooth3dAnchor,
	RASTER_3D_VIEWBOX_HEIGHT,
	RASTER_3D_VIEWBOX_TOP,
} from "./tooth3dAnchorManifest";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// Ref-counted singleton print-media subscription: 2 global listeners total across all 32 teeth
// (instead of 32 x 3 = 96 window/matchMedia listeners), torn down cleanly to 0 on last unmount.
const printMediaSubscribers = new Set<() => void>();
let isPrintMediaSnapshot = false;
let detachPrintMediaListeners: (() => void) | null = null;

function notifyPrintMediaSubscribers(next: boolean): void {
	if (isPrintMediaSnapshot === next) return;
	isPrintMediaSnapshot = next;
	for (const listener of printMediaSubscribers) {
		listener();
	}
}

export function subscribePrintMedia(listener: () => void): () => void {
	printMediaSubscribers.add(listener);
	if (typeof window !== "undefined" && detachPrintMediaListeners === null) {
		const onBeforePrint = () => notifyPrintMediaSubscribers(true);
		const onAfterPrint = () => notifyPrintMediaSubscribers(false);
		window.addEventListener("beforeprint", onBeforePrint);
		window.addEventListener("afterprint", onAfterPrint);
		const mql = typeof window.matchMedia === "function" ? window.matchMedia("print") : null;
		const onMediaChange = (e: MediaQueryListEvent) => notifyPrintMediaSubscribers(e.matches);
		if (mql) {
			if (mql.matches) isPrintMediaSnapshot = true;
			mql.addEventListener("change", onMediaChange);
		}
		detachPrintMediaListeners = () => {
			window.removeEventListener("beforeprint", onBeforePrint);
			window.removeEventListener("afterprint", onAfterPrint);
			mql?.removeEventListener("change", onMediaChange);
			isPrintMediaSnapshot = false;
		};
	}

	return () => {
		printMediaSubscribers.delete(listener);
		if (printMediaSubscribers.size === 0 && detachPrintMediaListeners !== null) {
			const detach = detachPrintMediaListeners;
			detachPrintMediaListeners = null;
			detach();
		}
	};
}

export function getPrintMediaSnapshot(): boolean {
	return isPrintMediaSnapshot;
}

function getPrintMediaServerSnapshot(): boolean {
	return false;
}

function useIsPrintMedia(): boolean {
	return useSyncExternalStore(
		subscribePrintMedia,
		getPrintMediaSnapshot,
		getPrintMediaServerSnapshot,
	);
}

function useObservedCellWidth(
	svgRef: React.RefObject<SVGSVGElement | null>,
	enabled: boolean,
): number | null {
	const [measured, setMeasured] = useState<number | null>(null);

	useIsomorphicLayoutEffect(() => {
		const el = svgRef.current;
		if (!enabled || !el) return;
		const host =
			(typeof el.closest === "function" ? el.closest("[data-tooth-number]") : null) ??
			el.parentElement;
		if (!host) return;

		const update = () => {
			const w = host.clientWidth;
			setMeasured((prev) => (w > 0 && Math.abs((prev ?? 0) - w) > 0.25 ? w : prev));
		};
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(host);
		return () => observer.disconnect();
	}, [svgRef, enabled]);

	return measured;
}

export interface Raster3dToothLayerProps {
	readonly toothNumber: number;
	readonly toothData?: ToothData | undefined;
	readonly layers: Tooth46LayerFlags;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly showGingivalMargin?: boolean | undefined;
	readonly badgeRadius?: number | undefined;
	readonly badgeCy?: number | undefined;
	readonly showBadge?: boolean | undefined;
	readonly forceVectorFallback?: boolean | undefined;
	readonly hasLeftBridgeNeighbor?: boolean | undefined;
	readonly hasRightBridgeNeighbor?: boolean | undefined;
	readonly isCompactViewport?: boolean | undefined;
	readonly isFlipped?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
}

export const Raster3dToothLayer: React.FC<Raster3dToothLayerProps> = React.memo(({
	toothNumber,
	toothData,
	layers,
	isDark,
	zoom,
	showGingivalMargin = true,
	badgeRadius = 13.5,
	badgeCy,
	showBadge = true,
	forceVectorFallback = false,
	hasLeftBridgeNeighbor,
	hasRightBridgeNeighbor,
	isCompactViewport,
	isFlipped,
	ariaLabel,
}) => {
	const { t, formatTooth } = useClinicLocale();
	const svgRef = useRef<SVGSVGElement | null>(null);
	const g = getTooth3dAnchor(toothNumber);
	const existingPrefix = useOdontogramIdPrefix();
	const rawLocalUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const prefix = existingPrefix || `r3dl-${toothNumber}-${rawLocalUid}`;
	const hasGlobalSharedDefs = useOdontogramSharedDefs();
	const sid = useCallback(
		(localId: string) => {
			if (
				hasGlobalSharedDefs &&
				(localId === "soft" ||
					localId === "soft2" ||
					localId === "caries" ||
					localId === "pulp" ||
					localId === "apex" ||
					localId === "gloss" ||
					localId === "gold" ||
					localId === "ponticZirc" ||
					localId === "metal" ||
					localId === "ti" ||
					localId === "stripes")
			) {
				const resolved = localId === "ponticZirc" && isDark ? "r3d-ponticZirc-dark" : `r3d-${localId}`;
				return scopeOdontogramId(prefix, resolved);
			}
			return scopeOdontogramId(prefix, `r3d-${toothNumber}-${localId}`);
		},
		[hasGlobalSharedDefs, isDark, prefix, toothNumber],
	);
	const isPrint = useIsPrintMedia();
	const [loadFailed, setLoadFailed] = useState<boolean>(
		() => (g ? hasOdontogram3dSpriteFailed(g.spritePath) : true),
	);
	const measuredCellW = useObservedCellWidth(svgRef, Boolean(g && !loadFailed && !forceVectorFallback && !isPrint));

	const handleImageError = useCallback(() => {
		if (g) {
			markOdontogram3dSpriteFailed(g.spritePath);
		}
		setLoadFailed(true);
	}, [g]);

	const model = useMemo(
		() => resolveRaster3dClinicalModel(toothData, layers),
		[toothData, layers],
	);

	const isUpper = isMaxillaryTooth(toothNumber);
	const effectiveBadgeCy = badgeCy ?? (isUpper ? 16 : 176);

	// Seamless Wheeler 2.0 fallback for pediatric (51-85), supernumerary (191..498/91..98), A4 print, or missing/failed sprites
	if (!g || loadFailed || forceVectorFallback || isPrint) {
		return (
			<AnatomicalTooth
				toothNumber={toothNumber}
				layers={layers}
				isDark={isPrint ? false : isDark}
				zoom={zoom}
				isFlipped={isFlipped}
				badgeRadius={badgeRadius}
				badgeCy={effectiveBadgeCy}
				showBadge={showBadge}
			/>
		);
	}

	const lowSpec = isLowSpecFilterDisabled();
	const dir = getCrownDirection(g);
	const crownH = getCrownHeightPx(g);
	const svgHeightPx = 218 * zoom;
	const pxPerUnit = svgHeightPx / RASTER_3D_VIEWBOX_HEIGHT;

	// Scale strictly by height; fit horizontal viewBox to cell width so adjacent teeth join seamlessly.
	const compactViewport =
		isCompactViewport ??
		(typeof window !== "undefined" &&
			typeof window.matchMedia === "function" &&
			window.matchMedia("(max-width: 639px)").matches);
	const targetWidthPx = measuredCellW ?? (zoom <= 0.85 ? getCanonicalCellWidthPx(toothNumber, compactViewport) : g.w * pxPerUnit);
	const viewBoxW = targetWidthPx / pxPerUnit;
	const viewBoxX = (g.w - viewBoxW) * 0.5;
	const laneBleed = 0.75 / pxPerUnit;

	const cxCenter = (g.crownL + g.crownR) * 0.5;
	const primaryApex = getPrimaryApex(g);
	const resectionY = primaryApex ? primaryApex.y + dir * Math.abs(g.cejMean - primaryApex.y) * 0.16 : 0;
	const impactedTransform = model.impacted
		? `rotate(${dir * 14} ${cxCenter.toFixed(1)} ${g.cejMean.toFixed(1)}) translate(0 ${(-dir * crownH * 0.55).toFixed(1)})`
		: undefined;

	const spriteClipPath = model.bridge === "pontic"
		? `url(#${sid("ponticCrown")})`
		: model.hideRoots || model.ghost === "planned"
			? `url(#${sid("crown")})`
			: model.brokenCrown
				? `url(#${sid("broken")})`
				: undefined;

	// NOTE: NEVER apply CSS `filter` on an inner SVG `<g>` wrapping `<image>`!
	// Chromium/Blink compositor blanks the entire `<g>` (all 31 natural teeth vanish in Dark Mode
	// while titanium implant overlays rendered outside the `<g>` remain visible).
	// Use safe native SVG `opacity` on the `<g>` / `<image>` instead.
	const naturalSpriteGroupOpacity =
		model.ghost === "missing"
			? 0.14
			: model.ghost === "planned"
				? 0.24
				: isDark
					? 0.9
					: 1;

	// Map canonical ToothStatusBadge (cx=50, cy=16 upper / cy=176 lower) onto the 676-unit sprite canvas.
	// In compact previews (zoom ~0.33), lock the rendered badge diameter to ~18px so FDI digits stay crisp (~10px)
	// without colliding across narrow 22px lower incisors.
	const isCompactBadge = compactViewport || zoom < 0.7;
	const effectiveBadgeR = isCompactBadge ? Math.min(badgeRadius, 15.5) : Math.min(badgeRadius, 13.4);
	const badgeScale = isCompactBadge
		? Math.max(2.55, Math.min(5.6, 18 / (2 * effectiveBadgeR * pxPerUnit)))
		: 2.55;
	const badgeTargetY = g.lower ? (isCompactBadge ? 616 : 574) : (isCompactBadge ? -38 : -22);
	const badgeTranslateX = g.w * 0.5 - 50 * badgeScale;
	const badgeTranslateY = badgeTargetY - effectiveBadgeCy * badgeScale;

	const sharedProps = {
		toothNumber,
		g,
		m: model,
		sid,
		isDark,
		lowSpec,
		showGingiva: showGingivalMargin,
		laneLeft: viewBoxX,
		laneRight: viewBoxX + viewBoxW,
		hasLeftBridgeNeighbor,
		hasRightBridgeNeighbor,
	};

	const ponticPapillaY = g.cej[0]?.[1] ?? (isUpper ? 389.5 : 185.5);
	const naturalZenithY = isUpper ? Math.min(...g.cej.map(([, y]) => y)) : Math.max(...g.cej.map(([, y]) => y));
	const ponticZenithY = naturalZenithY + dir * 10;
	const ponticL = Math.min(g.crownL - 1, viewBoxX + 9);
	const ponticR = Math.max(g.crownR + 1, viewBoxX + viewBoxW - 9);
	const ponticW = Math.max(60, ponticR - ponticL);
	const ponticOccY = isUpper ? Math.max(534, g.crownEdge + 19) : Math.min(42, g.crownEdge - 19);
	const ponticShoulderY = ponticPapillaY + dir * 8;
	const ponticEquatorY = ponticPapillaY + dir * (crownH * 0.56);
	const ponticOccShoulderY = ponticOccY - dir * 8;
	const ponticFullPath =
		`M ${ponticL.toFixed(1)} ${ponticShoulderY.toFixed(1)} ` +
		`C ${(ponticL + 6).toFixed(1)} ${(ponticPapillaY - dir * 10).toFixed(1)}, ${(cxCenter - ponticW * 0.24).toFixed(1)} ${ponticZenithY.toFixed(1)}, ${cxCenter.toFixed(1)} ${ponticZenithY.toFixed(1)} ` +
		`C ${(cxCenter + ponticW * 0.24).toFixed(1)} ${ponticZenithY.toFixed(1)}, ${(ponticR - 6).toFixed(1)} ${(ponticPapillaY - dir * 10).toFixed(1)}, ${ponticR.toFixed(1)} ${ponticShoulderY.toFixed(1)} ` +
		`C ${(ponticR + 1).toFixed(1)} ${ponticEquatorY.toFixed(1)}, ${(cxCenter + ponticW * 0.36).toFixed(1)} ${ponticOccShoulderY.toFixed(1)}, ${cxCenter.toFixed(1)} ${ponticOccY.toFixed(1)} ` +
		`C ${(cxCenter - ponticW * 0.36).toFixed(1)} ${ponticOccShoulderY.toFixed(1)}, ${(ponticL - 1).toFixed(1)} ${ponticEquatorY.toFixed(1)}, ${ponticL.toFixed(1)} ${ponticShoulderY.toFixed(1)} Z`;
	const ponticSpriteTransform = `translate(${cxCenter.toFixed(1)} 440) scale(1.18 1.14) translate(${(-cxCenter).toFixed(1)} -440)`;
	const ponticFillId = model.crown?.material.gradientKey ?? "ponticZirc";

	const anatomyBody = (
		<>
			{/* Layer 0: Periapical lesions behind roots */}
			<Raster3dPeriapicalBackLayer {...sharedProps} />

			{/* Layer 1: Arch-level bridge bar */}
			<Raster3dBridgeLayer {...sharedProps} />

			{/* Layer 2: 3D WebP sprite + alpha-masked clinical overlays */}
			{!model.hideNaturalSprite && (
				<g
					opacity={naturalSpriteGroupOpacity}
				>
					{model.bridge === "pontic" && model.crown ? (
						<g data-testid={`r3d-pontic-shell-${toothNumber}`}>
							{/* Full-proportion ovate zirconia pontic crown matching neighbor abutment 3D WebP shading & height */}
							<path
								d={ponticFullPath}
								fill={`url(#${sid(ponticFillId)})`}
								stroke={isDark ? "#94a3b8" : "#cbd5e1"}
								strokeOpacity="0.45"
								strokeWidth="1.1"
								strokeLinejoin="round"
							/>
							<g clipPath={`url(#${sid("ponticCrown")})`}>
								<g transform={ponticSpriteTransform}>
									<image
										href={g.spritePath}
										x={0}
										y={0}
										width={g.w}
										height={g.h}
										opacity={isDark ? 0.82 : 0.9}
										onError={handleImageError}
										data-testid={`raster3d-sprite-image-${toothNumber}`}
									/>
								</g>
								<path
									d={ponticFullPath}
									fill={model.crown.material.gradientKey ? `url(#${sid(model.crown.material.gradientKey)})` : model.crown.material.fill}
									opacity={model.crown.material.opacity}
									style={lowSpec ? undefined : { mixBlendMode: "multiply" }}
								/>
								<path
									d={ponticFullPath}
									fill={`url(#${sid("gloss")})`}
									opacity={isDark ? 0.42 : 0.65}
									style={lowSpec ? undefined : { mixBlendMode: "screen" }}
								/>
								{model.ghost === "none" && <Raster3dPathologyOverlay {...sharedProps} />}
							</g>
						</g>
					) : (
						<g transform={impactedTransform}>
							<g clipPath={spriteClipPath}>
								<g clipPath={model.resection ? `url(#${sid("cut")})` : undefined}>
									{/* Base WebP sprite carries its own alpha channel — render directly outside <mask> to prevent Chromium SVG alpha-mask blank-crown race */}
									<image
										href={g.spritePath}
										x={0}
										y={0}
										width={g.w}
										height={g.h}
										onError={handleImageError}
										data-testid={`raster3d-sprite-image-${toothNumber}`}
									/>
									{model.ghost === "none" && (
										<g mask={`url(#${sid("sil")})`}>
											<Raster3dPathologyOverlay {...sharedProps} />
										</g>
									)}
									{model.resection && primaryApex && (
										<ellipse
											data-testid={`r3d-apicoectomy-${toothNumber}`}
											cx={primaryApex.x}
											cy={resectionY}
											rx={10}
											ry={6}
											fill="#9ca3af"
											stroke="#4b5563"
											strokeWidth="2"
										/>
									)}
								</g>
							</g>
						</g>
					)}
					{model.brokenCrown && (
						<path
							data-testid={`r3d-radix-stump-${toothNumber}`}
							d={buildBrokenRootEdgePath(g)}
							fill="none"
							stroke="#7c5a3a"
							strokeOpacity="0.45"
							strokeWidth="3"
							clipPath={`url(#${sid("crown")})`}
						/>
					)}
				</g>
			)}
			{model.ghost === "planned" && (
				<g data-testid={`r3d-planned-crown-${toothNumber}`}>
					<path
						d={buildCrownClipPath(g)}
						mask={`url(#${sid("sil")})`}
						fill={isDark ? "rgba(96, 165, 250, 0.30)" : "rgba(219, 234, 254, 0.65)"}
					/>
					<path
						d={buildPlannedCrownOutlinePath(g)}
						fill="none"
						stroke={isDark ? "#60a5fa" : "#2563eb"}
						strokeWidth="4"
						strokeDasharray="10 6"
						strokeLinejoin="round"
					/>
				</g>
			)}
			{model.ghost === "missing" && (
				<path
					data-testid={`r3d-missing-socket-${toothNumber}`}
					d={buildMissingSocketOutlinePath(g)}
					fill="none"
					stroke={isDark ? "#94a3b8" : "#64748b"}
					strokeOpacity={isDark ? 0.72 : 0.7}
					strokeWidth="4.5"
					strokeDasharray="14 9"
					strokeLinejoin="round"
				/>
			)}

			{/* Layer 3: Titanium Implant Fixture */}
			<Raster3dImplantOverlay {...sharedProps} />

			{/* Layer 4: Seamless Dynamic Gingiva + Perio (Recession, Pockets, BOP, Furcation, Mobility) */}
			<Raster3dPerioAndGingivaOverlay {...sharedProps} />
		</>
	);

	const displayToothLabel = formatTooth(toothNumber);
	const translatedAriaLabel = t("clinical.tooth3dAriaLabel", { toothLabel: displayToothLabel });
	const resolvedAriaLabel =
		ariaLabel ??
		(translatedAriaLabel !== "clinical.tooth3dAriaLabel"
			? translatedAriaLabel
			: ruRuClinical.tooth3dAriaLabel.replace("{toothLabel}", displayToothLabel));

	const svgNode = (
		<ToothNumberContext.Provider value={toothNumber}>
			<svg
				ref={svgRef}
				viewBox={`${viewBoxX.toFixed(2)} ${RASTER_3D_VIEWBOX_TOP} ${viewBoxW.toFixed(2)} ${RASTER_3D_VIEWBOX_HEIGHT}`}
				width={Number(targetWidthPx.toFixed(2))}
				height={Number(svgHeightPx.toFixed(2))}
				className="block overflow-visible"
				style={{ display: "block", overflow: "visible" }}
				aria-label={resolvedAriaLabel}
				role="img"
				data-testid={`raster3d-tooth-svg-${toothNumber}`}
				data-render-mode="raster3d"
				data-canonical-sprite={g.spritePath}
			>
				<defs>
					<mask
						id={sid("sil")}
						maskUnits="userSpaceOnUse"
						x={-20}
						y={RASTER_3D_VIEWBOX_TOP}
						width={g.w + 40}
						height={RASTER_3D_VIEWBOX_HEIGHT}
						style={{ maskType: "alpha" }}
					>
						<image href={g.spritePath} x={0} y={0} width={g.w} height={g.h} />
					</mask>
					{model.impacted && (
						<mask
							id={sid("silT")}
							maskUnits="userSpaceOnUse"
							x={-60}
							y={RASTER_3D_VIEWBOX_TOP}
							width={g.w + 120}
							height={RASTER_3D_VIEWBOX_HEIGHT}
							style={{ maskType: "alpha" }}
						>
							<image href={g.spritePath} x={0} y={0} width={g.w} height={g.h} transform={impactedTransform} />
						</mask>
					)}
					<clipPath id={sid("lane")}>
						<rect
							x={viewBoxX - laneBleed}
							y={RASTER_3D_VIEWBOX_TOP}
							width={viewBoxW + 2 * laneBleed}
							height={RASTER_3D_VIEWBOX_HEIGHT}
						/>
					</clipPath>
					<clipPath id={sid("crown")}>
						<path d={buildCrownClipPath(g)} />
					</clipPath>
					{model.bridge === "pontic" && (
						<clipPath id={sid("ponticCrown")}>
							<path d={ponticFullPath} />
						</clipPath>
					)}
					{model.brokenCrown && (
						<clipPath id={sid("broken")}>
							<path d={buildRootClipPath(g)} />
							<path d={buildBrokenRootEdgePath(g)} />
						</clipPath>
					)}
					{model.resection && (
						<clipPath id={sid("cut")}>
							<rect
								x={-20}
								width={g.w + 40}
								y={dir === 1 ? resectionY : RASTER_3D_VIEWBOX_TOP}
								height={dir === 1 ? g.h - resectionY + 40 : resectionY - RASTER_3D_VIEWBOX_TOP}
							/>
						</clipPath>
					)}
					{!hasGlobalSharedDefs && (
						<>
							{!lowSpec && (
								<>
									<filter id={sid("soft")} x="-30%" y="-30%" width="160%" height="160%">
										<feGaussianBlur stdDeviation="5" />
									</filter>
									<filter id={sid("soft2")} x="-30%" y="-30%" width="160%" height="160%">
										<feGaussianBlur stdDeviation="2.2" />
									</filter>
								</>
							)}
							<radialGradient id={sid("caries")}>
								<stop offset="0%" stopColor="#3a1f0c" stopOpacity="0.95" />
								<stop offset="55%" stopColor="#6b3d1a" stopOpacity="0.75" />
								<stop offset="100%" stopColor="#8a5a2b" stopOpacity="0" />
							</radialGradient>
							<radialGradient id={sid("pulp")}>
								<stop offset="0%" stopColor="#ef4444" stopOpacity="0.9" />
								<stop offset="60%" stopColor="#f87171" stopOpacity="0.45" />
								<stop offset="100%" stopColor="#fca5a5" stopOpacity="0" />
							</radialGradient>
							<radialGradient id={sid("apex")}>
								<stop offset="0%" stopColor="#dc2626" stopOpacity="0.65" />
								<stop offset="58%" stopColor="#7f1d1d" stopOpacity="0.35" />
								<stop offset="100%" stopColor="#7f1d1d" stopOpacity="0" />
							</radialGradient>
							<linearGradient id={sid("gloss")} x1="0" y1="0" x2="1" y2="1">
								<stop offset="0%" stopColor="#ffffff" stopOpacity="0.62" />
								<stop offset="45%" stopColor="#ffffff" stopOpacity="0.12" />
								<stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
							</linearGradient>
							<linearGradient id={sid("gold")} x1="0" y1="0" x2="1" y2="0.15">
								<stop offset="0%" stopColor="#9a6b13" />
								<stop offset="28%" stopColor="#eab308" />
								<stop offset="50%" stopColor="#fef08a" />
								<stop offset="74%" stopColor="#ca8a04" />
								<stop offset="100%" stopColor="#78350f" />
							</linearGradient>
							<linearGradient id={sid("ponticZirc")} x1="0" y1="0" x2="1" y2="0.15">
								<stop offset="0%" stopColor={isDark ? "#b4b0a8" : "#ece9e2"} />
								<stop offset="28%" stopColor={isDark ? "#d6d2ca" : "#faf9f6"} />
								<stop offset="52%" stopColor={isDark ? "#eae7e0" : "#ffffff"} />
								<stop offset="76%" stopColor={isDark ? "#d6d2ca" : "#f7f5f0"} />
								<stop offset="100%" stopColor={isDark ? "#b4b0a8" : "#e5e1d8"} />
							</linearGradient>
							<linearGradient id={sid("metal")} x1="0" y1="0" x2="1" y2="0.15">
								<stop offset="0%" stopColor="#475569" />
								<stop offset="30%" stopColor="#cbd5e1" />
								<stop offset="52%" stopColor="#f8fafc" />
								<stop offset="75%" stopColor="#94a3b8" />
								<stop offset="100%" stopColor="#334155" />
							</linearGradient>
							<linearGradient id={sid("ti")} x1="0" y1="0" x2="1" y2="0">
								<stop offset="0%" stopColor="#6b7280" />
								<stop offset="35%" stopColor="#e5e7eb" />
								<stop offset="60%" stopColor="#c0c6cd" />
								<stop offset="100%" stopColor="#4b5563" />
							</linearGradient>
							<pattern
								id={sid("stripes")}
								width="14"
								height="14"
								patternUnits="userSpaceOnUse"
								patternTransform="rotate(45)"
							>
								<rect width="6" height="14" fill="#2563eb" opacity="0.28" />
							</pattern>
						</>
					)}
					<linearGradient
						id={sid("gum")}
						gradientUnits="userSpaceOnUse"
						x1={0}
						y1={g.cejMean}
						x2={0}
						y2={g.cejMean - dir * 92}
					>
						<stop offset="0%" stopColor={isDark ? "#E87C82" : "#D8686C"} stopOpacity="0.13" />
						<stop offset="55%" stopColor={isDark ? "#E87C82" : "#D8686C"} stopOpacity="0.07" />
						<stop offset="100%" stopColor={isDark ? "#E87C82" : "#D8686C"} stopOpacity="0" />
					</linearGradient>
				</defs>

				{/* Preserve maxillary translate(0, 32) badge-clearance marker invariant with net 0 vertical drift */}
				{isUpper ? (
					<g transform="translate(0, 32)">
						<g transform="translate(0, -32)">{anatomyBody}</g>
					</g>
				) : (
					anatomyBody
				)}

				{/* Layer 7: Canonical DENTE ToothStatusBadge */}
				{showBadge && layers.showBadge !== false && (
					<g transform={`translate(${badgeTranslateX.toFixed(1)}, ${badgeTranslateY.toFixed(1)}) scale(${badgeScale})`}>
						<ToothStatusBadge
							layers={{
								...layers,
								...(model.implant === "planned" ? { implantStage: "pure" } : {}),
								...(model.veneer && !layers.statusBadge ? { statusBadge: "veneer" } : {}),
								...(model.obturation !== "none" && !model.crown && !model.filling && !model.caries && !layers.guttaPercha && !layers.statusBadge
									? { guttaPercha: true }
									: {}),
							}}
							isDark={isDark}
							cx={50}
							cy={effectiveBadgeCy}
							r={effectiveBadgeR}
							toothNumber={toothNumber}
						/>
					</g>
				)}
			</svg>
		</ToothNumberContext.Provider>
	);

	return existingPrefix ? svgNode : (
		<OdontogramIdPrefixContext.Provider value={prefix}>
			{svgNode}
		</OdontogramIdPrefixContext.Provider>
	);
});

Raster3dToothLayer.displayName = "Raster3dToothLayer";
