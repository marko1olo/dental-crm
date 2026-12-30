/**
 * CbctVolume3DViewCube.tsx — Interactive 3D orientation cube and dynamic anatomical edge badges
 * for CbctVolume3DViewport (Oraxis 0.4.9+ orientation UX on DENTE Darkroom design tokens).
 *
 * Uses `computeVolume3DRotationMatrix` SSOT so edge labels (`Справа`/`Слева`/`Спереди`/`Сзади`/
 * `Сверху`/`Снизу`) always agree with the actual WebGL2 raymarcher camera matrix.
 * Mobile (390×844): starts collapsed to a >=44×44px toggle so the tooth center stays unobstructed;
 * expanded `Сверху`/`Снизу` actions enforce >=44px touch height.
 */

import React, { useState } from "react";
import { Compass, RotateCcw, X } from "lucide-react";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { DenteButton } from "../../../ui";
import { computeVolume3DRotationMatrix } from "../cbctVolume3DMath";
import { checkIsAngleNear } from "./volumeCameraControls";

export type ViewCubeFaceKey = "F" | "B" | "L" | "R" | "S" | "I";
export type ViewCubeCornerKey = "fl" | "fr" | "bl" | "br";
export type AnatomicalEdgeSide = "R" | "L" | "A" | "P" | "S" | "I";

export interface ViewCubePresetSpec {
	readonly key: string;
	readonly shortLabel: string;
	readonly labelRu: string;
	readonly yaw: number;
	readonly pitch: number;
}

export const CBCT_VIEW_CUBE_PITCH_MAX = 89.5;
export const CBCT_VIEW_CUBE_PITCH_MIN = -89.5;

export function clampViewCubePitch(pitch: number): number {
	if (!Number.isFinite(pitch)) return 0;
	return Math.max(CBCT_VIEW_CUBE_PITCH_MIN, Math.min(CBCT_VIEW_CUBE_PITCH_MAX, pitch));
}

export const VIEW_CUBE_FACES: Readonly<Record<ViewCubeFaceKey, ViewCubePresetSpec>> = {
	F: { key: "F", shortLabel: "F", labelRu: "Спереди", yaw: 0, pitch: 0 },
	B: { key: "B", shortLabel: "B", labelRu: "Сзади", yaw: 180, pitch: 0 },
	L: { key: "L", shortLabel: "L", labelRu: "Слева", yaw: -90, pitch: 0 },
	R: { key: "R", shortLabel: "R", labelRu: "Справа", yaw: 90, pitch: 0 },
	S: { key: "S", shortLabel: "Сверху", labelRu: "Сверху", yaw: 0, pitch: 85 },
	I: { key: "I", shortLabel: "Снизу", labelRu: "Снизу", yaw: 0, pitch: -85 },
};

export const VIEW_CUBE_CORNERS_45: Readonly<Record<ViewCubeCornerKey, ViewCubePresetSpec>> = {
	fl: { key: "fl", shortLabel: "45°", labelRu: "Спереди слева 45°", yaw: -45, pitch: 15 },
	fr: { key: "fr", shortLabel: "45°", labelRu: "Спереди справа 45°", yaw: 45, pitch: 15 },
	bl: { key: "bl", shortLabel: "45°", labelRu: "Сзади слева 45°", yaw: -135, pitch: 15 },
	br: { key: "br", shortLabel: "45°", labelRu: "Сзади справа 45°", yaw: 135, pitch: 15 },
};

const ALL_CUBE_PRESETS: readonly ViewCubePresetSpec[] = [
	VIEW_CUBE_FACES.F,
	VIEW_CUBE_FACES.B,
	VIEW_CUBE_FACES.L,
	VIEW_CUBE_FACES.R,
	VIEW_CUBE_FACES.S,
	VIEW_CUBE_FACES.I,
	VIEW_CUBE_CORNERS_45.fl,
	VIEW_CUBE_CORNERS_45.fr,
	VIEW_CUBE_CORNERS_45.bl,
	VIEW_CUBE_CORNERS_45.br,
];

/**
 * Resolves the human-readable Russian view orientation label for the current camera `(yaw, pitch)`.
 * Returns `"Свободный вид"` when the camera does not match any face or 45° corner within `tolerance`.
 */
export function resolveViewCubeLabel(yaw: number, pitch: number, tolerance = 12): string {
	if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return "Свободный вид";
	for (const preset of ALL_CUBE_PRESETS) {
		if (checkIsAngleNear(yaw, pitch, preset.yaw, preset.pitch, tolerance)) {
			return preset.labelRu;
		}
	}
	return "Свободный вид";
}

export interface AnatomicalEdgeBadge {
	readonly side: AnatomicalEdgeSide;
	readonly labelRu: string;
	readonly tone: "lateral" | "sagittal" | "vertical";
}

export interface ViewportEdgeOrientationBadges {
	readonly left: AnatomicalEdgeBadge;
	readonly right: AnatomicalEdgeBadge;
	readonly top: AnatomicalEdgeBadge;
	readonly bottom: AnatomicalEdgeBadge;
}

const ANATOMICAL_AXES: readonly {
	readonly side: AnatomicalEdgeSide;
	readonly labelRu: string;
	readonly tone: AnatomicalEdgeBadge["tone"];
	readonly normal: readonly [number, number, number];
}[] = [
	{ side: "R", labelRu: "Справа", tone: "lateral", normal: [-1, 0, 0] },
	{ side: "L", labelRu: "Слева", tone: "lateral", normal: [1, 0, 0] },
	{ side: "A", labelRu: "Спереди", tone: "sagittal", normal: [0, -1, 0] },
	{ side: "P", labelRu: "Сзади", tone: "sagittal", normal: [0, 1, 0] },
	{ side: "S", labelRu: "Сверху", tone: "vertical", normal: [0, 0, 1] },
	{ side: "I", labelRu: "Снизу", tone: "vertical", normal: [0, 0, -1] },
];

function resolveDominantEdgeBadge(
	vx: number,
	vy: number,
	vz: number,
	fallback: AnatomicalEdgeBadge,
): AnatomicalEdgeBadge {
	let bestDot = -Infinity;
	let best: AnatomicalEdgeBadge = fallback;
	for (const axis of ANATOMICAL_AXES) {
		const dot = vx * axis.normal[0] + vy * axis.normal[1] + vz * axis.normal[2];
		if (dot > bestDot) {
			bestDot = dot;
			best = { side: axis.side, labelRu: axis.labelRu, tone: axis.tone };
		}
	}
	return best;
}

/**
 * Computes exact anatomical labels at the 4 edges of the 3D viewport directly from
 * `computeVolume3DRotationMatrix(yaw, pitch)` (patient space: R=-X, L=+X, A=-Y, P=+Y, S=+Z, I=-Z).
 */
export function computeViewportEdgeOrientationBadges(
	yaw: number,
	pitch: number,
): ViewportEdgeOrientationBadges {
	const safeYaw = Number.isFinite(yaw) ? yaw : 0;
	const safePitch = Number.isFinite(pitch) ? pitch : 0;
	const rot = computeVolume3DRotationMatrix(safeYaw, safePitch);
	const col0 = rot[0] ?? [1, 0, 0];
	const col1 = rot[1] ?? [0, 0, 1];
	return {
		left: resolveDominantEdgeBadge(-col0[0], -col0[1], -col0[2], {
			side: "R",
			labelRu: "Справа",
			tone: "lateral",
		}),
		right: resolveDominantEdgeBadge(col0[0], col0[1], col0[2], {
			side: "L",
			labelRu: "Слева",
			tone: "lateral",
		}),
		top: resolveDominantEdgeBadge(col1[0], col1[1], col1[2], {
			side: "S",
			labelRu: "Сверху",
			tone: "vertical",
		}),
		bottom: resolveDominantEdgeBadge(-col1[0], -col1[1], -col1[2], {
			side: "I",
			labelRu: "Снизу",
			tone: "vertical",
		}),
	};
}

function getEdgeBadgeToneClasses(tone: AnatomicalEdgeBadge["tone"]): string {
	if (tone === "lateral") {
		return "bg-[#2b2416]/90 text-[#fde68a] border-[#a16207]/60";
	}
	if (tone === "sagittal") {
		return "bg-[#0f2926]/90 text-[#99f6e4] border-[#0d9488]/60";
	}
	return "bg-[var(--paper-strong)]/90 text-[#e2e8f0] border-[var(--line)]";
}

export interface CbctVolume3DOrientationBadgesProps {
	readonly yaw: number;
	readonly pitch: number;
}

export const CbctVolume3DOrientationBadges: React.FC<CbctVolume3DOrientationBadgesProps> = ({
	yaw,
	pitch,
}) => {
	const badges = computeViewportEdgeOrientationBadges(yaw, pitch);
	const pillBase =
		"px-2 py-0.5 rounded-full border text-[11px] font-medium leading-tight whitespace-nowrap shadow-sm";

	return (
		<div
			className="pointer-events-none select-none absolute inset-0 z-10"
			aria-hidden="true"
			data-testid="cbct-3d-edge-badges"
		>
			<span
				data-testid="cbct-3d-edge-badge-top"
				className={`hidden @[360px]:inline-flex items-center absolute top-12 left-1/2 -translate-x-1/2 ${pillBase} ${getEdgeBadgeToneClasses(badges.top.tone)}`}
			>
				{badges.top.labelRu}
			</span>
			<span
				data-testid="cbct-3d-edge-badge-bottom"
				className={`hidden @[360px]:inline-flex items-center absolute bottom-9 left-1/2 -translate-x-1/2 ${pillBase} ${getEdgeBadgeToneClasses(badges.bottom.tone)}`}
			>
				{badges.bottom.labelRu}
			</span>
			<span
				data-testid="cbct-3d-edge-badge-left"
				className={`inline-flex items-center absolute top-1/2 -translate-y-1/2 left-2 ${pillBase} ${getEdgeBadgeToneClasses(badges.left.tone)}`}
			>
				{badges.left.labelRu}
			</span>
			<span
				data-testid="cbct-3d-edge-badge-right"
				className={`inline-flex items-center absolute top-1/2 -translate-y-1/2 right-2 ${pillBase} ${getEdgeBadgeToneClasses(badges.right.tone)}`}
			>
				{badges.right.labelRu}
			</span>
		</div>
	);
};

export interface CbctVolume3DViewCubeProps {
	readonly yaw: number;
	readonly pitch: number;
	readonly onSelectOrientation: (yaw: number, pitch: number) => void;
	readonly onResetView: () => void;
	readonly initialExpanded?: boolean | undefined;
	readonly compact?: boolean | undefined;
}

export const CbctVolume3DViewCube: React.FC<CbctVolume3DViewCubeProps> = ({
	yaw,
	pitch,
	onSelectOrientation,
	onResetView,
	initialExpanded,
	compact = false,
}) => {
	const isMobile = useIsMobile();
	const [desktopExpanded, setDesktopExpanded] = useState<boolean>(initialExpanded ?? true);
	const [mobileExpanded, setMobileExpanded] = useState<boolean>(initialExpanded ?? false);
	const isExpanded = isMobile ? mobileExpanded : desktopExpanded;
	const setExpanded = (next: boolean) => {
		if (isMobile) setMobileExpanded(next);
		else setDesktopExpanded(next);
	};

	const activeLabel = resolveViewCubeLabel(yaw, pitch);

	const getCellClass = (preset: ViewCubePresetSpec, isCorner = false) => {
		const isActive = checkIsAngleNear(yaw, pitch, preset.yaw, preset.pitch, 12);
		const sizeCls = isCorner
			? "[&.dente-ui-btn]:h-6 [&.dente-ui-btn]:min-h-[24px] [&.dente-ui-btn]:px-0 text-[10px]"
			: "[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 text-[11px] font-semibold";
		const colorCls = isActive
			? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.20)] [&.dente-ui-btn]:text-white [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)]"
			: "[&.dente-ui-btn]:bg-[var(--paper-soft)]/85 [&.dente-ui-btn]:text-[#cbd5e1] hover:[&.dente-ui-btn]:text-white hover:[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:border-[var(--line)]";
		return `${sizeCls} max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 rounded-md border w-full shadow-none ${colorCls}`;
	};

	if (!isExpanded) {
		return (
			<div className="absolute bottom-9 left-2.5 z-20 pointer-events-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setExpanded(true)}
					aria-expanded={false}
					aria-label="Открыть куб ориентации"
					title={`Ориентация 3D: ${activeLabel}`}
					data-testid="cbct-viewcube-toggle-btn"
					className="[&.dente-ui-btn]:h-8 [&.dente-ui-btn]:min-h-[32px] max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:min-w-[44px] px-2.5 text-[11px] gap-1.5 bg-[var(--paper-strong)]/95 border-[var(--line)] text-[#f1f5f9] shadow-lg"
					leftIcon={<Compass className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
				>
					<span className="max-md:hidden whitespace-nowrap">Куб вида</span>
				</DenteButton>
			</div>
		);
	}

	const topActive = checkIsAngleNear(yaw, pitch, VIEW_CUBE_FACES.S.yaw, VIEW_CUBE_FACES.S.pitch, 12);
	const bottomActive = checkIsAngleNear(yaw, pitch, VIEW_CUBE_FACES.I.yaw, VIEW_CUBE_FACES.I.pitch, 12);

	return (
		<div
			data-testid="cbct-viewcube"
			aria-label="Куб ориентации 3D"
			className={`absolute bottom-9 left-2.5 z-20 pointer-events-auto select-none rounded-xl border border-[var(--line)] bg-[var(--paper-strong)]/92 backdrop-blur-md shadow-xl p-1.5 flex flex-col gap-1 text-[#f1f5f9] ${
				compact ? "w-[132px] max-md:w-[168px]" : "w-[144px] max-md:w-[168px]"
			}`}
		>
			<div className="flex items-center justify-between gap-1 px-0.5">
				<span
					data-testid="cbct-viewcube-label"
					className="text-[11px] font-medium text-[#e2e8f0] leading-tight whitespace-nowrap truncate"
					title={activeLabel}
				>
					{activeLabel}
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setExpanded(false)}
					aria-label="Свернуть куб ориентации"
					title="Свернуть куб ориентации"
					data-testid="cbct-viewcube-toggle-btn"
					className="[&.dente-ui-btn]:h-5 [&.dente-ui-btn]:w-5 [&.dente-ui-btn]:min-h-[20px] [&.dente-ui-btn]:min-w-[20px] [&.dente-ui-btn]:p-0 max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:min-w-[44px] text-[#cbd5e1] hover:text-white shrink-0"
					leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
				/>
			</div>

			<div className="grid grid-cols-3 gap-1">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_CORNERS_45.fl.yaw, VIEW_CUBE_CORNERS_45.fl.pitch)}
					title="Спереди слева под 45° (-45°, 15°)"
					aria-label={VIEW_CUBE_CORNERS_45.fl.labelRu}
					data-testid="cbct-viewcube-angle-fl"
					className={getCellClass(VIEW_CUBE_CORNERS_45.fl, true)}
				>
					45°
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_FACES.F.yaw, VIEW_CUBE_FACES.F.pitch)}
					title="Спереди: фас (0°, 0°)"
					aria-label={VIEW_CUBE_FACES.F.labelRu}
					data-testid="cbct-viewcube-face-F"
					className={getCellClass(VIEW_CUBE_FACES.F)}
				>
					F
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_CORNERS_45.fr.yaw, VIEW_CUBE_CORNERS_45.fr.pitch)}
					title="Спереди справа под 45° (45°, 15°)"
					aria-label={VIEW_CUBE_CORNERS_45.fr.labelRu}
					data-testid="cbct-viewcube-angle-fr"
					className={getCellClass(VIEW_CUBE_CORNERS_45.fr, true)}
				>
					45°
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_FACES.L.yaw, VIEW_CUBE_FACES.L.pitch)}
					title="Слева: левый профиль (-90°, 0°)"
					aria-label={VIEW_CUBE_FACES.L.labelRu}
					data-testid="cbct-viewcube-face-L"
					className={getCellClass(VIEW_CUBE_FACES.L)}
				>
					L
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onResetView}
					title="Сбросить вид по умолчанию"
					aria-label="Сбросить вид"
					data-testid="cbct-viewcube-center-reset"
					className="[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-0 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 rounded-md border border-[var(--line)] bg-[var(--paper-soft)] text-[#5eead4] hover:text-white hover:bg-[var(--paper)] w-full shadow-none"
					leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
				/>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_FACES.R.yaw, VIEW_CUBE_FACES.R.pitch)}
					title="Справа: правый профиль (90°, 0°)"
					aria-label={VIEW_CUBE_FACES.R.labelRu}
					data-testid="cbct-viewcube-face-R"
					className={getCellClass(VIEW_CUBE_FACES.R)}
				>
					R
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_CORNERS_45.bl.yaw, VIEW_CUBE_CORNERS_45.bl.pitch)}
					title="Сзади слева под 45° (-135°, 15°)"
					aria-label={VIEW_CUBE_CORNERS_45.bl.labelRu}
					data-testid="cbct-viewcube-angle-bl"
					className={getCellClass(VIEW_CUBE_CORNERS_45.bl, true)}
				>
					45°
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_FACES.B.yaw, VIEW_CUBE_FACES.B.pitch)}
					title="Сзади: затылок (180°, 0°)"
					aria-label={VIEW_CUBE_FACES.B.labelRu}
					data-testid="cbct-viewcube-face-B"
					className={getCellClass(VIEW_CUBE_FACES.B)}
				>
					B
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_CORNERS_45.br.yaw, VIEW_CUBE_CORNERS_45.br.pitch)}
					title="Сзади справа под 45° (135°, 15°)"
					aria-label={VIEW_CUBE_CORNERS_45.br.labelRu}
					data-testid="cbct-viewcube-angle-br"
					className={getCellClass(VIEW_CUBE_CORNERS_45.br, true)}
				>
					45°
				</DenteButton>
			</div>

			<div className="grid grid-cols-2 gap-1 pt-0.5 border-t border-[var(--line)]/70">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_FACES.S.yaw, VIEW_CUBE_FACES.S.pitch)}
					title="Вид сверху (0°, 85°)"
					aria-label="Сверху"
					data-testid="cbct-viewcube-top-btn"
					className={`[&.dente-ui-btn]:h-6 [&.dente-ui-btn]:min-h-[24px] [&.dente-ui-btn]:px-1 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 rounded-md border text-[11px] font-medium whitespace-nowrap shadow-none ${
						topActive
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.20)] [&.dente-ui-btn]:text-white [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)]"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)]/85 [&.dente-ui-btn]:text-[#e2e8f0] [&.dente-ui-btn]:border-[var(--line)] hover:[&.dente-ui-btn]:bg-[var(--paper)]"
					}`}
				>
					Сверху
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectOrientation(VIEW_CUBE_FACES.I.yaw, VIEW_CUBE_FACES.I.pitch)}
					title="Вид снизу (0°, -85°)"
					aria-label="Снизу"
					data-testid="cbct-viewcube-bottom-btn"
					className={`[&.dente-ui-btn]:h-6 [&.dente-ui-btn]:min-h-[24px] [&.dente-ui-btn]:px-1 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 rounded-md border text-[11px] font-medium whitespace-nowrap shadow-none ${
						bottomActive
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.20)] [&.dente-ui-btn]:text-white [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)]"
							: "[&.dente-ui-btn]:bg-[var(--paper-soft)]/85 [&.dente-ui-btn]:text-[#e2e8f0] [&.dente-ui-btn]:border-[var(--line)] hover:[&.dente-ui-btn]:bg-[var(--paper)]"
					}`}
				>
					Снизу
				</DenteButton>
			</div>
		</div>
	);
};
