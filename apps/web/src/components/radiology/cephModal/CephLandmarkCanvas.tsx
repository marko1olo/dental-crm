import React from "react";
import { showToast } from "../../GlobalToast";
import {
	CephalometricCanvas,
	type XrayFilterMode,
} from "../../orthodontics/CephalometricCanvas";
import {
	CEPHALOMETRIC_LANDMARKS,
	DEFAULT_CEPH_LANDMARKS_PRESET,
	type LandmarkKey,
	type LandmarkMap,
	type Point2D,
	type CephalometricAnalysisResult,
} from "../../orthodontics/cephalometricMath";
import { CephalometricMobileAccordion } from "../CephalometricReportTab";
import type { CephAiBackendPreference } from "../../orthodontics/cephAiInferenceService";
import type { CephAiStats, CephMobileViewId } from "./types";

export interface CephLandmarkCanvasProps {
	readonly landmarks: LandmarkMap;
	readonly setLandmarks: React.Dispatch<React.SetStateAction<LandmarkMap>>;
	readonly onLandmarkChange: (key: LandmarkKey, point: Point2D) => void;
	readonly onRemoveLandmark: (key: LandmarkKey) => void;
	readonly activeTargetKey: LandmarkKey | null;
	readonly setActiveTargetKey: (key: LandmarkKey | null) => void;
	readonly imageUrl: string | null;
	readonly setImageUrl: (url: string | null) => void;
	readonly filterMode: XrayFilterMode;
	readonly setFilterMode: (mode: XrayFilterMode) => void;
	readonly brightness: number;
	readonly contrast: number;
	readonly showPolygon: boolean;
	readonly setShowPolygon: React.Dispatch<React.SetStateAction<boolean>>;
	readonly showPlanes: boolean;
	readonly setShowPlanes: React.Dispatch<React.SetStateAction<boolean>>;
	readonly showLabels: boolean;
	readonly setShowLabels: React.Dispatch<React.SetStateAction<boolean>>;
	readonly scaleMmPerPixel: number | undefined;
	readonly setScaleMmPerPixel: (scale: number | undefined) => void;
	readonly onLoadPreset: () => void;
	readonly onResetLandmarks: () => void;
	readonly onRunAiAutoPlacement: () => void;
	readonly isAiInferring: boolean;
	readonly aiBackendBadge: string;
	readonly aiBackendLabel: string;
	readonly aiBackendPref: CephAiBackendPreference;
	readonly setAiBackendPref: (pref: CephAiBackendPreference) => void;
	readonly aiStats: CephAiStats | null;
	readonly analysis: CephalometricAnalysisResult;
	readonly mobileView: CephMobileViewId;
}

export function CephLandmarkCanvas({
	landmarks,
	setLandmarks,
	onLandmarkChange,
	onRemoveLandmark,
	activeTargetKey,
	setActiveTargetKey,
	imageUrl,
	setImageUrl,
	filterMode,
	setFilterMode,
	brightness,
	contrast,
	showPolygon,
	setShowPolygon,
	showPlanes,
	setShowPlanes,
	showLabels,
	setShowLabels,
	scaleMmPerPixel,
	setScaleMmPerPixel,
	onLoadPreset,
	onResetLandmarks,
	onRunAiAutoPlacement,
	isAiInferring,
	aiBackendBadge,
	aiBackendLabel,
	aiBackendPref,
	setAiBackendPref,
	aiStats,
	analysis,
	mobileView,
}: CephLandmarkCanvasProps) {
	return (
		<div
			className={`flex-1 min-w-0 min-h-0 flex-col p-2.5 sm:p-3 ceph-canvas-dark bg-[#070b10] text-slate-100 border-b lg:border-b-0 lg:border-r border-[var(--line)] lg:overflow-hidden ${mobileView === "canvas" ? "flex min-h-[360px]" : "hidden lg:flex"}`}
		>
			<div className="w-full flex-1 min-w-0 min-h-[340px] sm:min-h-[420px] lg:min-h-0 flex items-center justify-center relative overflow-hidden">
				<CephalometricCanvas
					className="w-full h-full"
					landmarks={landmarks}
					onLandmarkChange={(id, pt) => onLandmarkChange(id as LandmarkKey, pt)}
					onRemoveLandmark={(id) => onRemoveLandmark(id as LandmarkKey)}
					activeTargetKey={activeTargetKey}
					onSelectTargetKey={(key) => {
						if (!key) {
							setActiveTargetKey(null);
						} else if (CEPHALOMETRIC_LANDMARKS.some((l) => l.key === key)) {
							setActiveTargetKey(key as LandmarkKey);
						}
					}}
					imageUrl={imageUrl}
					onImageUpload={(url) => {
						setImageUrl(url);
						setScaleMmPerPixel(undefined);
						if (Object.keys(landmarks).length === 0) setLandmarks(DEFAULT_CEPH_LANDMARKS_PRESET);
						showToast("Снимок ТРГ загружен", "success");
					}}
					filterMode={filterMode}
					onFilterModeChange={setFilterMode}
					brightness={brightness}
					contrast={contrast}
					showPolygon={showPolygon}
					onTogglePolygon={() => setShowPolygon((prev) => !prev)}
					showPlanes={showPlanes}
					onTogglePlanes={() => setShowPlanes((prev) => !prev)}
					showLabels={showLabels}
					onToggleLabels={() => setShowLabels((prev) => !prev)}
					scaleMmPerPixel={scaleMmPerPixel}
					onScaleChange={setScaleMmPerPixel}
					onLoadPreset={onLoadPreset}
					onResetLandmarks={onResetLandmarks}
					onRunAiAutoPlacement={onRunAiAutoPlacement}
					isAiInferring={isAiInferring}
					aiBackendBadge={aiBackendBadge}
					aiBackendLabel={aiBackendLabel}
					aiBackendPref={aiBackendPref}
					onChangeAiBackendPref={(pref) => {
						if (pref === "auto" || pref === "template_norm" || pref === "class_1" || pref === "manual") {
							setAiBackendPref(pref);
						}
					}}
					aiInferenceStats={aiStats}
				/>
			</div>

			<CephalometricMobileAccordion
				analysis={analysis}
				landmarks={landmarks}
				activeTargetKey={activeTargetKey}
				onSelectTargetKey={(key) => {
					setActiveTargetKey(key);
					showToast(`Укажите точку «${CEPHALOMETRIC_LANDMARKS.find((l) => l.key === key)?.nameRu}» на снимке`, "info");
				}}
			/>
		</div>
	);
}
