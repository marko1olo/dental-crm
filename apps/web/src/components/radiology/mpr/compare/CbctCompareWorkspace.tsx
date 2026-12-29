/**
 * CbctCompareWorkspace.tsx — Рабочее пространство сравнения двух КТ «До / После» (`08AA-W3`).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 / 0.4.12 (`cmp3d.pyd`, `compare.pyd`, `cmpteeth.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * - 4 синхронных режима срезов: Наложение | Шторка | Рядом | По очереди.
 * - Выбор области совмещения: Череп | В. челюсть | Н. челюсть (`registrationRegion`).
 * - Бейдж точности совмещения (`RMSE мм` или честно «Не совмещено») в углу КАЖДОГО вьюпорта.
 * - 1 полоса прогресса с шагом, ETA по `performance.now()` и кнопкой «Остановить» (`AbortController`).
 * - Обезличенные проверки совместимости (0px шума при пустом списке).
 * - Сводка сдвига костей + интерактивная зубная формула FDI 11–48 (`CbctCompareToothChart`).
 * - Экспорт PDF + PNG + CSV с переключателем «Без имени пациента» (152-ФЗ).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	createIdentityMatrix4x4,
	type RigidMatrix4x4,
} from "../cbctVolumeCompare";
import { showToast } from "../../../GlobalToast";
import {
	COMPARE_VIEW_MODE_OPTIONS,
	computeActiveSliceDistanceMap,
	extractAxialCompareSlice,
	extractVolumeCompareMeta,
	sampleMovingSliceInFixedPlane,
	type CompareStudyMetaOverride,
	type CompareViewMode,
} from "./cbctCompareEngine";
import {
	buildBoneShiftSummary,
	buildToothDisplacementMap,
	computeToothDisplacementsFromPoses,
} from "./cbctCompareWheelerBridge";
import {
	exportCompareCsv,
	exportComparePdf,
	exportComparePngFromDataUrl,
	type CompareExportPayload,
} from "./cbctCompareExport";
import {
	CbctSecondStudyModal,
	type SelectedSecondStudyPayload,
} from "./CbctSecondStudyModal";
import {
	FLICKER_INTERVAL_MS,
	buildExportSnapshotDataUrl,
	type CbctCompareWorkspaceProps,
} from "./cbctCompareWorkspaceHelpers";
import { useCbctCompareRegistration } from "./useCbctCompareRegistration";
import { CbctCompareToolbar } from "./CbctCompareToolbar";
import { CbctCompareViewportPanel } from "./CbctCompareViewportPanel";
import { CbctCompareSidebar } from "./CbctCompareSidebar";

export type { CbctCompareWorkspaceProps } from "./cbctCompareWorkspaceHelpers";

export const CbctCompareWorkspace: React.FC<CbctCompareWorkspaceProps> = ({
	beforeVolume,
	initialAfterVolume = null,
	patientId,
	patientDisplayName,
	clinicTimezone,
	currentStudyId,
	beforeMeta,
	afterMeta: afterMetaProp,
	windowWidth = 2600,
	windowLevel = 720,
	patientStudies,
	onSelectPatientStudy,
	onSelectSecondStudy,
	boneLandmarks,
	beforeRegionLandmarks,
	afterRegionLandmarks,
	toothDeltas,
	beforeToothPoses,
	afterToothPoses,
	toothDeltaOptionsByFdi,
	initialViewMode = "overlay",
	initialRegistrationRegion = "skull",
	initialAnonymize = false,
	skipVolumetricRefine = false,
}) => {
	const [afterVolume, setAfterVolume] = useState<CbctVoxelVolume | null>(initialAfterVolume);
	const [afterLabel, setAfterLabel] = useState<string | null>(null);
	const [afterMetaState, setAfterMetaState] = useState<CompareStudyMetaOverride | null>(
		afterMetaProp ?? null,
	);
	const [isPickerOpen, setIsPickerOpen] = useState(false);

	const [viewMode, setViewMode] = useState<CompareViewMode>(initialViewMode);
	const [wipePct, setWipePct] = useState(50);
	const [flickerPhase, setFlickerPhase] = useState<"before" | "after">("before");
	const [flickerPlaying, setFlickerPlaying] = useState(true);
	const [sliceIndex, setSliceIndex] = useState(() =>
		beforeVolume && beforeVolume.dimensions.depth > 0
			? Math.floor(beforeVolume.dimensions.depth * 0.5)
			: 0,
	);
	const [selectedToothFdi, setSelectedToothFdi] = useState<number | null>(null);
	const [anonymize, setAnonymize] = useState(initialAnonymize);

	const compositeCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);

	const maxSliceIdx = Math.max(0, (beforeVolume?.dimensions.depth ?? 1) - 1);
	const clampedSliceIdx = Math.max(0, Math.min(maxSliceIdx, sliceIndex));

	useEffect(() => {
		if (initialAfterVolume) {
			setAfterVolume(initialAfterVolume);
		}
	}, [initialAfterVolume]);

	useEffect(() => {
		if (beforeVolume && beforeVolume.dimensions.depth > 0) {
			setSliceIndex((prev) =>
				prev > beforeVolume.dimensions.depth - 1
					? Math.floor(beforeVolume.dimensions.depth * 0.5)
					: prev,
			);
		}
	}, [beforeVolume]);

	// Flicker timer strictly cleaned up on mode switch, pause, or unmount.
	useEffect(() => {
		if (viewMode !== "flicker" || !flickerPlaying || !afterVolume) return;
		const timerId = window.setInterval(() => {
			setFlickerPhase((prev) => (prev === "before" ? "after" : "before"));
		}, FLICKER_INTERVAL_MS);
		return () => {
			window.clearInterval(timerId);
		};
	}, [viewMode, flickerPlaying, afterVolume]);

	const effectiveBeforeMeta = useMemo(
		() =>
			extractVolumeCompareMeta(beforeVolume, {
				...beforeMeta,
				patientName: beforeMeta?.patientName ?? patientDisplayName ?? beforeVolume?.patientName ?? null,
				seriesUid: beforeMeta?.seriesUid ?? currentStudyId ?? beforeVolume?.id ?? null,
			}),
		[beforeMeta, beforeVolume, currentStudyId, patientDisplayName],
	);

	const effectiveAfterMeta = useMemo(
		() => extractVolumeCompareMeta(afterVolume, afterMetaProp ?? afterMetaState),
		[afterMetaProp, afterMetaState, afterVolume],
	);

	const effectiveBeforeRegionLandmarks = beforeRegionLandmarks ?? boneLandmarks?.beforeMandible ?? null;
	const effectiveAfterRegionLandmarks = afterRegionLandmarks ?? boneLandmarks?.afterMandible ?? null;
	const hasRegionLandmarks = Boolean(effectiveBeforeRegionLandmarks || effectiveAfterRegionLandmarks);

	const handleOpenPicker = useCallback(() => {
		setIsPickerOpen(true);
	}, []);

	const {
		registrationRegion,
		setRegistrationRegion,
		regState,
		regResult,
		progress,
		compatibilityWarnings,
		rmseBadgeText,
		overlapWarning,
		resetRegistration,
		handleRunRegistration,
		handleStopRegistration,
	} = useCbctCompareRegistration({
		beforeVolume,
		afterVolume,
		effectiveBeforeMeta,
		effectiveAfterMeta,
		beforeMetaOverride: beforeMeta,
		afterMetaOverride: afterMetaProp ?? afterMetaState,
		beforeLandmarks: effectiveBeforeRegionLandmarks,
		afterLandmarks: effectiveAfterRegionLandmarks,
		initialRegistrationRegion,
		skipVolumetricRefine,
		onMissingAfterVolume: handleOpenPicker,
	});

	const prevBeforeIdRef = useRef<string | null>(beforeVolume?.id ?? null);
	useEffect(() => {
		const nextBeforeId = beforeVolume?.id ?? null;
		if (prevBeforeIdRef.current !== nextBeforeId) {
			prevBeforeIdRef.current = nextBeforeId;
			resetRegistration("replaced_before_study");
		}
	}, [beforeVolume?.id, resetRegistration]);

	const activeTransform: RigidMatrix4x4 = useMemo(
		() => (regState === "done" && regResult?.ok ? regResult.transform4x4 : createIdentityMatrix4x4()),
		[regResult, regState],
	);

	const toothMap = useMemo(() => {
		if (toothDeltas && toothDeltas.length > 0) {
			return buildToothDisplacementMap(toothDeltas);
		}
		if (beforeToothPoses && afterToothPoses) {
			return computeToothDisplacementsFromPoses(
				beforeToothPoses,
				afterToothPoses,
				toothDeltaOptionsByFdi,
			).byFdi;
		}
		return buildToothDisplacementMap([]);
	}, [afterToothPoses, beforeToothPoses, toothDeltaOptionsByFdi, toothDeltas]);

	const boneShiftSummary = useMemo(
		() =>
			buildBoneShiftSummary(
				boneLandmarks,
				regState === "done" && regResult?.ok ? regResult.transform4x4 : null,
			),
		[boneLandmarks, regResult, regState],
	);

	const sliceBundle = useMemo(() => {
		if (!beforeVolume || beforeVolume.isDisposed || !beforeVolume.data) return null;
		const fixedSlice = extractAxialCompareSlice(beforeVolume, clampedSliceIdx);
		if (!fixedSlice) return null;
		const alignedMoving =
			afterVolume && !afterVolume.isDisposed && afterVolume.data
				? sampleMovingSliceInFixedPlane(fixedSlice, beforeVolume.originMm, afterVolume, activeTransform)
				: null;
		return { fixedSlice, alignedMoving };
	}, [activeTransform, afterVolume, beforeVolume, clampedSliceIdx]);

	const sliceDiffMetrics = useMemo(() => {
		if (!sliceBundle?.alignedMoving || regState !== "done") return null;
		return computeActiveSliceDistanceMap(sliceBundle.fixedSlice, sliceBundle.alignedMoving);
	}, [regState, sliceBundle]);

	const handleSecondVolumeLoaded = useCallback(
		(payload: SelectedSecondStudyPayload) => {
			resetRegistration("replaced_second_study");
			setAfterVolume(payload.volume);
			setAfterMetaState(payload.meta);
			setAfterLabel(payload.labelRu);
			onSelectSecondStudy?.(payload);
		},
		[onSelectSecondStudy, resetRegistration],
	);

	const piiContext = useMemo(
		() => ({
			patientName: effectiveBeforeMeta?.patientName ?? patientDisplayName ?? null,
			birthDate: effectiveBeforeMeta?.birthDate ?? effectiveAfterMeta?.birthDate ?? null,
			patientId: patientId ?? null,
			beforeStudyId: currentStudyId ?? beforeVolume?.id ?? null,
			afterStudyId: afterVolume?.id ?? null,
			beforeSeriesUid: effectiveBeforeMeta?.seriesUid ?? beforeVolume?.id ?? null,
			afterSeriesUid: effectiveAfterMeta?.seriesUid ?? afterVolume?.id ?? null,
		}),
		[
			afterVolume,
			beforeVolume,
			currentStudyId,
			effectiveAfterMeta,
			effectiveBeforeMeta,
			patientDisplayName,
			patientId,
		],
	);

	const buildExportPayload = useCallback(
		(snapshotDataUrl: string | null): CompareExportPayload => {
			const modeOption = COMPARE_VIEW_MODE_OPTIONS.find((o) => o.value === viewMode);
			return {
				anonymize,
				...piiContext,
				beforeStudyDate: effectiveBeforeMeta?.studyDate ?? null,
				afterStudyDate: effectiveAfterMeta?.studyDate ?? null,
				clinicTimezone,
				registrationState: regState,
				rmseMm: regResult?.rmseMm ?? null,
				viewModeLabelRu: modeOption?.label ?? "Наложение",
				warnings: compatibilityWarnings,
				boneShiftSummary,
				toothDisplacements: Array.from(toothMap.values()),
				snapshotDataUrl,
			};
		},
		[
			anonymize,
			boneShiftSummary,
			clinicTimezone,
			compatibilityWarnings,
			effectiveAfterMeta,
			effectiveBeforeMeta,
			piiContext,
			regResult,
			regState,
			toothMap,
			viewMode,
		],
	);

	const handleExportPdf = useCallback(() => {
		const snapshot = buildExportSnapshotDataUrl({
			viewMode,
			compositeCanvas: compositeCanvasRef.current,
			beforeCanvas: beforeCanvasRef.current,
			afterCanvas: afterCanvasRef.current,
			rmseBadgeText,
			anonymize,
			patientDisplayName,
		});
		const res = exportComparePdf(buildExportPayload(snapshot));
		showToast(res.messageRu, res.ok ? "info" : "warning");
	}, [anonymize, buildExportPayload, patientDisplayName, rmseBadgeText, viewMode]);

	const handleExportPng = useCallback(() => {
		const snapshot = buildExportSnapshotDataUrl({
			viewMode,
			compositeCanvas: compositeCanvasRef.current,
			beforeCanvas: beforeCanvasRef.current,
			afterCanvas: afterCanvasRef.current,
			rmseBadgeText,
			anonymize,
			patientDisplayName,
		});
		if (!snapshot) {
			showToast("Сначала откройте вторую КТ, чтобы сохранить снимок сравнения.", "info");
			return;
		}
		const ok = exportComparePngFromDataUrl(snapshot, anonymize, afterVolume?.id ?? currentStudyId);
		if (ok) {
			showToast(
				anonymize ? "Снимок сравнения сохранён без имени пациента." : "Снимок сравнения сохранён.",
				"success",
			);
		} else {
			showToast("Не удалось сохранить изображение сравнения.", "warning");
		}
	}, [afterVolume, anonymize, currentStudyId, patientDisplayName, rmseBadgeText, viewMode]);

	const handleExportCsv = useCallback(() => {
		const res = exportCompareCsv(buildExportPayload(null));
		showToast(`Таблица сохранена: ${res.filename}`, "success");
	}, [buildExportPayload]);

	const handleViewportWheel = useCallback(
		(e: React.WheelEvent<HTMLDivElement>) => {
			if (!beforeVolume || beforeVolume.dimensions.depth <= 1) return;
			const delta = e.deltaY > 0 ? 1 : -1;
			setSliceIndex((prev) => Math.max(0, Math.min(maxSliceIdx, prev + delta)));
		},
		[beforeVolume, maxSliceIdx],
	);

	return (
		<div
			data-testid="cbct-compare-workspace"
			data-radiology-darkroom="true"
			className="flex-1 min-h-0 min-w-0 w-full h-full flex flex-col bg-[var(--bg)] text-[var(--ink)] overflow-hidden"
		>
			<CbctCompareToolbar
				viewMode={viewMode}
				onChangeViewMode={setViewMode}
				registrationRegion={registrationRegion}
				onChangeRegistrationRegion={setRegistrationRegion}
				hasAfterVolume={Boolean(afterVolume)}
				flickerPhase={flickerPhase}
				flickerPlaying={flickerPlaying}
				onToggleFlickerPlaying={() => setFlickerPlaying((prev) => !prev)}
				onStepFlickerPhase={() => setFlickerPhase((prev) => (prev === "before" ? "after" : "before"))}
				regState={regState}
				progress={progress}
				compatibilityWarnings={compatibilityWarnings}
				overlapWarning={overlapWarning}
				anonymize={anonymize}
				piiContext={piiContext}
				onOpenPicker={handleOpenPicker}
				onRunRegistration={() => {
					void handleRunRegistration();
				}}
				onStopRegistration={handleStopRegistration}
			/>

			<div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
				<CbctCompareViewportPanel
					beforeVolume={beforeVolume}
					afterVolume={afterVolume}
					afterLabel={afterLabel}
					viewMode={viewMode}
					wipePct={wipePct}
					flickerPhase={flickerPhase}
					clampedSliceIdx={clampedSliceIdx}
					maxSliceIdx={maxSliceIdx}
					onChangeSliceIdx={setSliceIndex}
					onChangeWipePct={setWipePct}
					onViewportWheel={handleViewportWheel}
					onOpenPicker={handleOpenPicker}
					regState={regState}
					regResult={regResult}
					rmseBadgeText={rmseBadgeText}
					sliceBundle={sliceBundle}
					sliceDiffMetrics={sliceDiffMetrics}
					windowWidth={windowWidth}
					windowLevel={windowLevel}
					compositeCanvasRef={compositeCanvasRef}
					beforeCanvasRef={beforeCanvasRef}
					afterCanvasRef={afterCanvasRef}
				/>

				<CbctCompareSidebar
					registrationRegion={registrationRegion}
					hasRegionLandmarks={hasRegionLandmarks}
					regState={regState}
					regResult={regResult}
					boneShiftSummary={boneShiftSummary}
					toothMap={toothMap}
					selectedToothFdi={selectedToothFdi}
					onSelectTooth={setSelectedToothFdi}
					anonymize={anonymize}
					onChangeAnonymize={setAnonymize}
					onExportPdf={handleExportPdf}
					onExportPng={handleExportPng}
					onExportCsv={handleExportCsv}
				/>
			</div>

			<CbctSecondStudyModal
				open={isPickerOpen}
				onClose={() => setIsPickerOpen(false)}
				patientId={patientId}
				currentStudyId={currentStudyId ?? beforeVolume?.id ?? null}
				currentSeriesUid={effectiveBeforeMeta?.seriesUid ?? beforeVolume?.id ?? null}
				clinicTimezone={clinicTimezone}
				patientStudies={patientStudies}
				onSelectPatientStudy={onSelectPatientStudy}
				onVolumeLoaded={handleSecondVolumeLoaded}
			/>
		</div>
	);
};
