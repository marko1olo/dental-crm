/**
 * DENTE Dental CRM — Vector 2.5D Clinical Parity Overlay (W57C)
 *
 * Non-invasive clinical overlay rendered in 100x218 Wheeler space alongside <AnatomicalTooth>
 * when renderMode === "vector25d" so bridge connectors (24-25-26), planned implants (45),
 * and periodontal markers (pockets, BOP, gingivitis, mobility, furcation, calculus) render
 * without mutating W57AB gate0/teeth files.
 */

import React from "react";
import { isMaxillaryTooth } from "@dental/shared";
import type { ToothData } from "../../chart/types/toothRendererTypes";
import { scopeOdontogramId, useOdontogramIdPrefix } from "../OdontogramSharedDefsContext";
import type { Tooth46LayerFlags } from "../tooth46Types";
import { resolveRaster3dClinicalModel } from "./Raster3dPathologyOverlay";
import { getVector25dCejSpec } from "./tooth3dAnchorManifest";

export interface Vector25dParityOverlayProps {
	readonly toothNumber: number;
	readonly toothData?: ToothData | undefined;
	readonly layers: Tooth46LayerFlags;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly hasLeftBridgeNeighbor?: boolean | undefined;
	readonly hasRightBridgeNeighbor?: boolean | undefined;
	readonly layerRole?: "bridge" | "overlay" | "both" | undefined;
}

export const Vector25dParityOverlay: React.FC<Vector25dParityOverlayProps> = React.memo(({
	toothNumber,
	toothData,
	layers,
	isDark,
	zoom,
	hasLeftBridgeNeighbor,
	hasRightBridgeNeighbor,
	layerRole = "both",
}) => {
	const prefix = useOdontogramIdPrefix();
	const m = resolveRaster3dClinicalModel(toothData, layers);
	const hasBridge = m.bridge !== "none" && (hasLeftBridgeNeighbor || hasRightBridgeNeighbor);
	const isPonticCrown = m.bridge === "pontic" && Boolean(m.crown);
	const hasPlannedImplant = m.implant === "planned";
	const stLower = String(toothData?.state ?? "").toLowerCase();
	const hasPulpitisCaries = stLower === "pulpitis" && m.caries.length > 0;
	const hasSecondaryCariesSpot = Boolean(m.secondaryCaries && m.filling);
	const hasPerio =
		m.pocketMm > 3 ||
		m.gumTone !== "normal" ||
		m.mobility > 0 ||
		m.furcation > 0 ||
		m.calculus;

	const renderBridge = layerRole === "both" || layerRole === "bridge";
	const renderOverlay = layerRole === "both" || layerRole === "overlay";
	if ((!renderBridge || !hasBridge) && (!renderOverlay || (!isPonticCrown && !hasPlannedImplant && !hasPerio && !hasPulpitisCaries && !hasSecondaryCariesSpot))) {
		return null;
	}

	const isUpper = isMaxillaryTooth(toothNumber);
	const dir = isUpper ? 1 : -1;
	const vecCej = getVector25dCejSpec(toothNumber);
	const cejY = vecCej.zenithY;
	const connY = isUpper ? 162 : 56;
	const ponticGradId = scopeOdontogramId(prefix, `v25d-pontic-grad-${toothNumber}`);
	const isGoldPontic = m.crown?.material.gradientKey === "gold";
	const isMetalPontic = m.crown?.material.gradientKey === "metal";
	const connectLeft = Boolean(hasLeftBridgeNeighbor);
	const connectRight = Boolean(hasRightBridgeNeighbor);
	const pocketColor = m.pocketMm >= 6 ? (isDark ? "#f87171" : "#dc2626") : (isDark ? "#fbbf24" : "#d97706");
	const pocketDepthPx = Math.min(48, m.pocketMm * 5.2);
	const pocketTipY = cejY - dir * pocketDepthPx;
	const pocketLabel = String(Math.round(m.pocketMm));
	const furcY = isUpper ? 92 : 122;
	const isMolar = toothNumber % 10 >= 6;
	const connLeftX = isMolar ? 4 : 8;
	const connLeftW = isMolar ? 12 : 12;
	const connRightX = isMolar ? 84 : 80;
	const connRightW = isMolar ? 12 : 12;
	const ponticBodyPath = isUpper
		? "M 16 131 C 30 122 40 120 50 120 C 60 120 70 122 84 131 C 88 150 86 172 80 187 C 74 195 62 197 50 197 C 38 197 26 195 20 187 C 14 172 12 150 16 131 Z"
		: "M 16 87 C 30 96 40 98 50 98 C 60 98 70 96 84 87 C 88 68 86 46 80 31 C 74 23 62 21 50 21 C 38 21 26 23 20 31 C 14 46 12 68 16 87 Z";

	return (
		<svg
			viewBox="0 0 100 218"
			width={100 * zoom}
			height={218 * zoom}
			aria-hidden="true"
			data-testid={layerRole === "bridge" ? `v25d-bridge-layer-${toothNumber}` : `v25d-parity-${toothNumber}`}
			style={{
				position: "absolute",
				top: 0,
				left: "50%",
				transform: "translateX(-50%)",
				overflow: "visible",
				pointerEvents: "none",
				zIndex: layerRole === "bridge" ? 1 : 5,
			}}
		>
			<defs>
				{renderOverlay && isPonticCrown && (
					<linearGradient
						id={ponticGradId}
						x1="0"
						y1={isUpper ? "0" : "1"}
						x2="0"
						y2={isUpper ? "1" : "0"}
					>
						{isGoldPontic ? (
							<>
								<stop offset="0%" stopColor="#9a6b13" />
								<stop offset="30%" stopColor="#eab308" />
								<stop offset="52%" stopColor="#fef08a" />
								<stop offset="76%" stopColor="#ca8a04" />
								<stop offset="100%" stopColor="#78350f" />
							</>
						) : isMetalPontic ? (
							<>
								<stop offset="0%" stopColor="#475569" />
								<stop offset="32%" stopColor="#cbd5e1" />
								<stop offset="54%" stopColor="#f8fafc" />
								<stop offset="78%" stopColor="#94a3b8" />
								<stop offset="100%" stopColor="#334155" />
							</>
						) : isDark ? (
							<>
								<stop offset="0%" stopColor="#9c9385" />
								<stop offset="22%" stopColor="#c7bfb0" />
								<stop offset="55%" stopColor="#e8e1d5" />
								<stop offset="88%" stopColor="#d2cac0" />
								<stop offset="100%" stopColor="#b0a798" />
							</>
						) : (
							<>
								<stop offset="0%" stopColor="#e8e3da" />
								<stop offset="20%" stopColor="#f7f5f0" />
								<stop offset="55%" stopColor="#ffffff" />
								<stop offset="85%" stopColor="#f4efe6" />
								<stop offset="100%" stopColor="#e8decb" />
							</>
						)}
					</linearGradient>
				)}
			</defs>

			{/* Interproximal bridge connectors strictly in contact embrasures behind crowns */}
			{renderBridge && hasBridge && (
				<g
					data-testid={`v25d-bridge-${toothNumber}`}
					data-connect-left={String(connectLeft)}
					data-connect-right={String(connectRight)}
				>
					{connectLeft && (
						<rect
							x={connLeftX}
							y={connY - 3}
							width={connLeftW}
							height={6}
							rx={3}
							fill="#f1f5f9"
							fillOpacity="0.92"
							stroke="#64748b"
							strokeOpacity="0.7"
							strokeWidth="1"
						/>
					)}
					{connectRight && (
						<rect
							x={connRightX}
							y={connY - 3}
							width={connRightW}
							height={6}
							rx={3}
							fill="#f1f5f9"
							fillOpacity="0.92"
							stroke="#64748b"
							strokeOpacity="0.7"
							strokeWidth="1"
						/>
					)}
				</g>
			)}

			{/* Full-proportion ovate pontic crown hugging scalloped gingival crest */}
			{renderOverlay && isPonticCrown && (
				<g data-testid={`v25d-pontic-crown-${toothNumber}`}>
					<path
						d={ponticBodyPath}
						fill={`url(#${ponticGradId})`}
						stroke={isDark ? "#a39887" : "#8b7f6e"}
						strokeWidth="0.9"
						strokeLinejoin="round"
					/>
					<path
						d={
							isUpper
								? "M 18 134 C 31 127 41 126 50 126 C 59 126 69 127 82 134 C 69 130 59 129 50 129 C 41 129 31 130 18 134 Z"
								: "M 18 84 C 31 91 41 92 50 92 C 59 92 69 91 82 84 C 69 88 59 89 50 89 C 41 89 31 88 18 84 Z"
						}
						fill={isDark ? "rgba(115, 105, 92, 0.25)" : "rgba(180, 166, 146, 0.22)"}
					/>
					<path
						d={isUpper ? "M 50 156 C 50 168 50 179 50 190" : "M 50 62 C 50 50 50 39 50 28"}
						fill="none"
						stroke={isDark ? "rgba(160, 153, 141, 0.52)" : "rgba(124, 117, 104, 0.45)"}
						strokeWidth="0.7"
						strokeLinecap="round"
					/>
					<path
						d={isUpper ? "M 39 187 C 45 190.5 55 190.5 61 187" : "M 39 31 C 45 27.5 55 27.5 61 31"}
						fill="none"
						stroke={isDark ? "rgba(248, 245, 240, 0.35)" : "rgba(255, 255, 255, 0.85)"}
						strokeWidth="0.9"
						strokeLinecap="round"
					/>
				</g>
			)}

			{/* Pulpitis proximal caries parity (e.g. tooth 22 distal caries + red canal) */}
			{renderOverlay && hasPulpitisCaries && (
				<g data-testid={`v25d-pulpitis-caries-${toothNumber}`}>
					{m.caries.map((surf) => {
						const isRight = (toothNumber >= 21 && toothNumber <= 28) || (toothNumber >= 31 && toothNumber <= 38);
						const cxSpot = surf === "D" ? (isRight ? 63 : 37) : surf === "M" ? (isRight ? 37 : 63) : 50;
						const cySpot = isUpper ? 166 : 52;
						return (
							<g key={surf}>
								<ellipse cx={cxSpot} cy={cySpot} rx={7.5} ry={9.5} fill="rgba(120, 53, 15, 0.48)" />
								<ellipse cx={cxSpot} cy={cySpot} rx={4.2} ry={5.8} fill="#451a03" opacity="0.88" />
							</g>
						);
					})}
				</g>
			)}

			{/* Secondary caries under filling parity (e.g. tooth 11 Пд) */}
			{renderOverlay && hasSecondaryCariesSpot && (
				<g data-testid={`v25d-secondary-caries-${toothNumber}`}>
					{m.filling?.surfaces.map((surf) => {
						const isRight = (toothNumber >= 21 && toothNumber <= 28) || (toothNumber >= 31 && toothNumber <= 38);
						const cxSpot = surf === "M" ? (isRight ? 36 : 64) : surf === "D" ? (isRight ? 64 : 36) : 50;
						const cySpot = isUpper ? 167 : 51;
						return (
							<g key={surf}>
								<ellipse
									cx={cxSpot}
									cy={cySpot}
									rx={8}
									ry={10.5}
									fill="rgba(120, 53, 15, 0.56)"
									stroke="#991b1b"
									strokeWidth="1.2"
									strokeDasharray="2.5 2"
								/>
								<ellipse cx={cxSpot} cy={cySpot} rx={4.5} ry={6.5} fill="#451a03" opacity="0.92" />
							</g>
						);
					})}
				</g>
			)}

			{/* Planned Implant dashed fixture + dashed planned crown */}
			{renderOverlay && hasPlannedImplant && (
				<g data-testid={`v25d-planned-implant-${toothNumber}`}>
					<path
						d={
							isUpper
								? "M 32 126 Q 30 150 36 170 Q 50 174 64 170 Q 70 150 68 126 Z"
								: "M 32 92 Q 30 68 36 48 Q 50 44 64 48 Q 70 68 68 92 Z"
						}
						fill={isDark ? "rgba(96, 165, 250, 0.28)" : "rgba(219, 234, 254, 0.65)"}
						stroke={isDark ? "#60a5fa" : "#2563eb"}
						strokeWidth="1.6"
						strokeDasharray="4 2.5"
					/>
					<path
						d={
							isUpper
								? "M 41 122 L 59 122 L 55 44 Q 50 39 45 44 Z"
								: "M 41 96 L 59 96 L 55 174 Q 50 179 45 174 Z"
						}
						fill="#93c5fd"
						fillOpacity="0.22"
						stroke={isDark ? "#60a5fa" : "#2563eb"}
						strokeWidth="1.6"
						strokeDasharray="4 2.5"
					/>
				</g>
			)}

			{/* Calculus cervical deposit */}
			{renderOverlay && m.calculus && (
				<path
					data-testid={`v25d-calculus-${toothNumber}`}
					d={`M 31 ${(cejY - dir * 3).toFixed(1)} Q 50 ${(cejY + dir * 4).toFixed(1)} 69 ${(cejY - dir * 3).toFixed(1)}`}
					fill="none"
					stroke="#92400e"
					strokeOpacity="0.88"
					strokeWidth="4.2"
					strokeLinecap="round"
				/>
			)}

			{/* Gingivitis / BOP cervical highlight + bleeding dots */}
			{renderOverlay && m.gumTone !== "normal" && (
				<g data-testid={`v25d-gum-${toothNumber}`}>
					<path
						d={`M 33 ${cejY} Q 50 ${(cejY - dir * 5).toFixed(1)} 67 ${cejY}`}
						fill="none"
						stroke="#dc2626"
						strokeOpacity="0.9"
						strokeWidth="2.8"
						strokeLinecap="round"
					/>
					{m.gumTone === "bleeding" &&
						[38, 50, 62].map((bx) => (
							<circle
								key={bx}
								cx={bx}
								cy={cejY - dir * 2}
								r={2.1}
								fill="#dc2626"
								stroke={isDark ? "#0f172a" : "#ffffff"}
								strokeWidth="0.7"
							/>
						))}
				</g>
			)}

			{/* Periodontal pocket probe + depth pill */}
			{renderOverlay && m.pocketMm > 3 && (
				<g data-testid={`v25d-pocket-${toothNumber}`}>
					<line
						x1={27}
						y1={cejY}
						x2={27}
						y2={pocketTipY}
						stroke={pocketColor}
						strokeWidth="2.4"
						strokeLinecap="round"
					/>
					<rect
						x={32}
						y={pocketTipY - 7}
						width={14}
						height={14}
						rx={4}
						fill={isDark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.94)"}
						stroke={pocketColor}
						strokeWidth="1.1"
					/>
					<text
						x={39}
						y={pocketTipY}
						fontSize="10.5"
						fontWeight="800"
						fill={pocketColor}
						textAnchor="middle"
						dominantBaseline="central"
					>
						{pocketLabel}
					</text>
				</g>
			)}

			{/* Furcation triangle */}
			{renderOverlay && m.furcation > 0 && (
				<g
					transform={`translate(50 ${furcY})`}
					data-testid={`v25d-furcation-${toothNumber}`}
				>
					<path
						d={`M 0 ${-dir * 8} L 7 ${dir * 5} L -7 ${dir * 5} Z`}
						fill={m.furcation >= 3 ? "#d97706" : isDark ? "#0f172a" : "#ffffff"}
						stroke={isDark ? "#fbbf24" : "#b45309"}
						strokeWidth="1.6"
						strokeLinejoin="round"
					/>
					{m.furcation === 2 && (
						<path d={`M 0 ${-dir * 8} L 0 ${dir * 5} L -7 ${dir * 5} Z`} fill={isDark ? "#fbbf24" : "#b45309"} />
					)}
				</g>
			)}

			{/* Mobility parentheses (( )) */}
			{renderOverlay && m.mobility > 0 && (
				<g data-testid={`v25d-mobility-${toothNumber}`}>
					{Array.from({ length: Math.min(3, m.mobility) }).map((_, idx) => {
						const xL = 22 + idx * 4.5;
						const xR = 78 - idx * 4.5;
						const y0 = isUpper ? 132 : 52;
						const y1 = isUpper ? 168 : 88;
						const yMid = (y0 + y1) * 0.5;
						return (
							<g key={idx} fill="none" stroke={isDark ? "#a78bfa" : "#7c3aed"} strokeWidth="1.8" strokeLinecap="round">
								<path d={`M ${xL} ${y0} Q ${xL - 8} ${yMid} ${xL} ${y1}`} />
								<path d={`M ${xR} ${y0} Q ${xR + 8} ${yMid} ${xR} ${y1}`} />
							</g>
						);
					})}
				</g>
			)}
		</svg>
	);
});

Vector25dParityOverlay.displayName = "Vector25dParityOverlay";
