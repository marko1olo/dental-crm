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
 * - Бейдж точности совмещения (`RMSE мм` или честно «Не совмещено») в углу КАЖДОГО вьюпорта.
 * - 1 полоса прогресса с текущим шагом, ETA по `performance.now()` и кнопкой «Остановить» (`AbortController`).
 * - Проверки совместимости (`evaluateVolumeCompareChecks`) и перекрытия (`evaluateCompareOverlap`).
 * - Сводка сдвига костей + интерактивная зубная формула FDI 11–48 (`CbctCompareToothChart`).
 * - Экспорт PDF + PNG + CSV с переключателем «Без имени пациента» (152-ФЗ).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	AlertTriangle,
	Download,
	FileSpreadsheet,
	FolderOpen,
	GitCompareArrows,
	Pause,
	Play,
	Printer,
	Square,
} from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	createIdentityMatrix4x4,
	evaluateVolumeCompareChecks,
	type RigidMatrix4x4,
	type ToothAxisPoseMm,
	type ToothMovementDeltaOptions,
	type ToothMovementDeltaResult,
} from "../cbctVolumeCompare";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteProgressBar,
	DenteSegmented,
	DenteSlider,
	DenteSwitch,
} from "../../../ui";
import {
	COMPARE_VIEW_MODE_OPTIONS,
	computeActiveSliceDistanceMap,
	extractAxialCompareSlice,
	extractVolumeCompareMeta,
	formatEtaRu,
	formatRmseBadgeRu,
	renderCompareSliceRgba,
	runCompareRegistrationPipeline,
	sampleMovingSliceInFixedPlane,
	type CompareProgressSnapshot,
	type CompareRegistrationOutput,
	type CompareRegistrationState,
	type CompareStudyMetaOverride,
	type CompareViewMode,
} from "./cbctCompareEngine";
import {
	buildBoneShiftSummary,
	buildToothDisplacementMap,
	computeToothDisplacementsFromPoses,
	type CompareBoneLandmarksInput,
} from "./cbctCompareWheelerBridge";
import {
	exportCompareCsv,
	exportComparePdf,
	exportComparePngFromDataUrl,
	type CompareExportPayload,
} from "./cbctCompareExport";
import { CbctCompareToothChart } from "./CbctCompareToothChart";
import {
	CbctSecondStudyModal,
	type SelectedSecondStudyPayload,
} from "./CbctSecondStudyModal";

export interface CbctCompareWorkspaceProps {
	readonly beforeVolume: CbctVoxelVolume | null;
	readonly initialAfterVolume?: CbctVoxelVolume | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientDisplayName?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly currentStudyId?: string | null | undefined;
	readonly beforeMeta?: CompareStudyMetaOverride | null | undefined;
	readonly afterMeta?: CompareStudyMetaOverride | null | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly patientStudies?: readonly ImagingStudy[] | undefined;
	readonly onSelectPatientStudy?: ((study: ImagingStudy) => Promise<void> | void) | undefined;
	readonly onSelectSecondStudy?: ((payload: SelectedSecondStudyPayload) => void) | undefined;
	readonly boneLandmarks?: CompareBoneLandmarksInput | null | undefined;
	readonly toothDeltas?: readonly ToothMovementDeltaResult[] | null | undefined;
	readonly beforeToothPoses?: readonly ToothAxisPoseMm[] | null | undefined;
	readonly afterToothPoses?: readonly ToothAxisPoseMm[] | null | undefined;
	readonly toothDeltaOptionsByFdi?: ReadonlyMap<number, ToothMovementDeltaOptions> | null | undefined;
	readonly initialViewMode?: CompareViewMode | undefined;
	readonly initialAnonymize?: boolean | undefined;
	readonly skipVolumetricRefine?: boolean | undefined;
}

const FLICKER_INTERVAL_MS = 850;

function drawRgbaToCanvas(
	canvas: HTMLCanvasElement | null,
	width: number,
	height: number,
	rgba: Uint8ClampedArray,
	imageDataRef: React.MutableRefObject<ImageData | null>,
): void {
	if (!canvas) return;
	if (canvas.width !== width || canvas.height !== height) {
		canvas.width = width;
		canvas.height = height;
	}
	const ctx = canvas.getContext("2d");
	if (!ctx || typeof ImageData === "undefined") return;
	let img = imageDataRef.current;
	if (!img || img.width !== width || img.height !== height) {
		img = ctx.createImageData(width, height);
		imageDataRef.current = img;
	}
	img.data.set(rgba);
	ctx.putImageData(img, 0, 0);
}

function buildExportSnapshotDataUrl(params: {
	readonly viewMode: CompareViewMode;
	readonly compositeCanvas: HTMLCanvasElement | null;
	readonly beforeCanvas: HTMLCanvasElement | null;
	readonly afterCanvas: HTMLCanvasElement | null;
	readonly rmseBadgeText: string;
	readonly anonymize: boolean;
	readonly patientDisplayName?: string | undefined;
}): string | null {
	if (typeof document === "undefined") return null;
	try {
		const isDual = params.viewMode === "side_by_side";
		const srcA = isDual ? params.beforeCanvas : params.compositeCanvas;
		const srcB = isDual ? params.afterCanvas : null;
		if (!srcA || srcA.width <= 0 || srcA.height <= 0) return null;

		const gap = isDual ? 8 : 0;
		const headerH = 28;
		const totalW = isDual && srcB && srcB.width > 0 ? srcA.width + gap + srcB.width : srcA.width;
		const totalH = Math.max(srcA.height, srcB?.height ?? 0) + headerH;

		const out = document.createElement("canvas");
		out.width = totalW;
		out.height = totalH;
		const ctx = out.getContext("2d");
		if (!ctx) return null;

		ctx.fillStyle = "#06090c";
		ctx.fillRect(0, 0, totalW, totalH);
		ctx.fillStyle = "#0e141a";
		ctx.fillRect(0, 0, totalW, headerH);
		ctx.fillStyle = "#e2e8f0";
		ctx.font = "600 12px -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
		const cleanPatientName = params.patientDisplayName?.trim() ?? "";
		const label = params.anonymize
			? `Сравнение КТ · Без имени пациента · ${params.rmseBadgeText}`
			: cleanPatientName
				? `Сравнение КТ · ${cleanPatientName} · ${params.rmseBadgeText}`
				: `Сравнение КТ · ${params.rmseBadgeText}`;
		ctx.fillText(label, 10, 18);
		ctx.drawImage(srcA, 0, headerH);
		if (isDual && srcB && srcB.width > 0) {
			ctx.drawImage(srcB, srcA.width + gap, headerH);
		}
		return out.toDataURL("image/png");
	} catch (err: unknown) {
		clientLogger.warn("[CbctCompareWorkspace] Failed to capture composite PNG snapshot", err, {
			module: "CbctCompareWorkspace",
		});
		return null;
	}
}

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
	toothDeltas,
	beforeToothPoses,
	afterToothPoses,
	toothDeltaOptionsByFdi,
	initialViewMode = "overlay",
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

	const [regState, setRegState] = useState<CompareRegistrationState>("idle");
	const [regResult, setRegResult] = useState<CompareRegistrationOutput | null>(null);
	const [progress, setProgress] = useState<CompareProgressSnapshot | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	const compositeCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const compositeImgDataRef = useRef<ImageData | null>(null);
	const beforeImgDataRef = useRef<ImageData | null>(null);
	const afterImgDataRef = useRef<ImageData | null>(null);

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

	useEffect(() => {
		return () => {
			abortRef.current?.abort("unmount");
			compositeImgDataRef.current = null;
			beforeImgDataRef.current = null;
			afterImgDataRef.current = null;
		};
	}, []);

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

	const activeTransform: RigidMatrix4x4 = useMemo(
		() => (regState === "done" && regResult?.ok ? regResult.transform4x4 : createIdentityMatrix4x4()),
		[regResult, regState],
	);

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

	const compatibilityWarnings = useMemo(() => {
		if (!beforeVolume || !afterVolume) return [];
		if (regResult?.checks && regState === "done") return regResult.checks;
		return evaluateVolumeCompareChecks(effectiveBeforeMeta, effectiveAfterMeta);
	}, [afterVolume, beforeVolume, effectiveAfterMeta, effectiveBeforeMeta, regResult, regState]);

	const rmseBadgeText = formatRmseBadgeRu(regState, regResult?.rmseMm ?? null);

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

	useEffect(() => {
		if (!sliceBundle?.alignedMoving) return;
		const { fixedSlice, alignedMoving } = sliceBundle;
		if (viewMode === "side_by_side") {
			const beforeRgba = renderCompareSliceRgba({
				fixedSlice,
				alignedMovingData: alignedMoving,
				mode: "before",
				windowWidth,
				windowLevel,
			});
			const afterRgba = renderCompareSliceRgba({
				fixedSlice,
				alignedMovingData: alignedMoving,
				mode: "after",
				windowWidth,
				windowLevel,
			});
			drawRgbaToCanvas(beforeCanvasRef.current, fixedSlice.width, fixedSlice.height, beforeRgba, beforeImgDataRef);
			drawRgbaToCanvas(afterCanvasRef.current, fixedSlice.width, fixedSlice.height, afterRgba, afterImgDataRef);
			return;
		}
		const renderMode =
			viewMode === "flicker"
				? flickerPhase
				: viewMode === "wipe"
					? "wipe"
					: "overlay";
		const rgba = renderCompareSliceRgba({
			fixedSlice,
			alignedMovingData: alignedMoving,
			mode: renderMode,
			wipePct,
			windowWidth,
			windowLevel,
		});
		drawRgbaToCanvas(compositeCanvasRef.current, fixedSlice.width, fixedSlice.height, rgba, compositeImgDataRef);
	}, [flickerPhase, sliceBundle, viewMode, windowLevel, windowWidth, wipePct]);

	const handleSecondVolumeLoaded = useCallback(
		(payload: SelectedSecondStudyPayload) => {
			abortRef.current?.abort("replaced_second_study");
			abortRef.current = null;
			setAfterVolume(payload.volume);
			setAfterMetaState(payload.meta);
			setAfterLabel(payload.labelRu);
			setRegState("idle");
			setRegResult(null);
			setProgress(null);
			onSelectSecondStudy?.(payload);
		},
		[onSelectSecondStudy],
	);

	const handleStopRegistration = useCallback(() => {
		abortRef.current?.abort("user_stopped");
		abortRef.current = null;
		setRegResult(null);
		setRegState("aborted");
		setProgress((prev) =>
			prev
				? {
						...prev,
						state: "aborted",
						stepLabelRu: "Совмещение остановлено",
						etaSeconds: null,
					}
				: null,
		);
	}, []);

	const handleRunRegistration = useCallback(async () => {
		if (!beforeVolume || !afterVolume) {
			setIsPickerOpen(true);
			return;
		}
		abortRef.current?.abort("restarted");
		const ctrl = new AbortController();
		abortRef.current = ctrl;
		setRegResult(null);
		setRegState("running");
		setProgress({
			state: "running",
			stepIndex: 0,
			totalSteps: skipVolumetricRefine ? 5 : 6,
			progressPct: 5,
			stepLabelRu: "Готовим совмещение двух КТ",
			etaSeconds: null,
			elapsedMs: 0,
		});

		try {
			const res = await runCompareRegistrationPipeline({
				beforeVolume,
				afterVolume,
				beforeMeta: effectiveBeforeMeta,
				afterMeta: effectiveAfterMeta,
				skipVolumetricRefine,
				signal: ctrl.signal,
				onProgress: (snap) => {
					if (!ctrl.signal.aborted && abortRef.current === ctrl) {
						setProgress(snap);
					}
				},
			});
			if (abortRef.current !== ctrl) return;
			if (ctrl.signal.aborted || res.aborted) {
				abortRef.current = null;
				setRegResult(null);
				setRegState("aborted");
				setProgress((prev) =>
					prev ? { ...prev, state: "aborted", stepLabelRu: "Совмещение остановлено", etaSeconds: null } : null,
				);
				return;
			}
			abortRef.current = null;
			setRegResult(res);
			setRegState(res.ok ? "done" : "error");
			if (!res.ok) {
				showToast(res.warningRu ?? "Не удалось совместить снимки", "warning");
			}
		} catch (err: unknown) {
			if (abortRef.current !== ctrl) return;
			abortRef.current = null;
			if (ctrl.signal.aborted) {
				setRegResult(null);
				setRegState("aborted");
				return;
			}
			clientLogger.warn("[CbctCompareWorkspace] Registration failed", err, {
				module: "CbctCompareWorkspace",
			});
			setRegResult(null);
			setRegState("error");
			setProgress(null);
			showToast("Не удалось совместить две КТ. Проверьте файлы и нажмите «Повторить».", "error");
		}
	}, [afterVolume, beforeVolume, effectiveAfterMeta, effectiveBeforeMeta, skipVolumetricRefine]);

	const buildExportPayload = useCallback(
		(snapshotDataUrl: string | null): CompareExportPayload => {
			const modeOption = COMPARE_VIEW_MODE_OPTIONS.find((o) => o.value === viewMode);
			return {
				anonymize,
				patientName: effectiveBeforeMeta?.patientName ?? patientDisplayName ?? null,
				birthDate: effectiveBeforeMeta?.birthDate ?? effectiveAfterMeta?.birthDate ?? null,
				patientId: patientId ?? null,
				beforeStudyId: currentStudyId ?? beforeVolume?.id ?? null,
				afterStudyId: afterVolume?.id ?? null,
				beforeSeriesUid: effectiveBeforeMeta?.seriesUid ?? beforeVolume?.id ?? null,
				afterSeriesUid: effectiveAfterMeta?.seriesUid ?? afterVolume?.id ?? null,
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
			afterVolume,
			anonymize,
			beforeVolume,
			boneShiftSummary,
			clinicTimezone,
			compatibilityWarnings,
			currentStudyId,
			effectiveAfterMeta,
			effectiveBeforeMeta,
			patientDisplayName,
			patientId,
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
			showToast(anonymize ? "Снимок сравнения сохранён без имени пациента." : "Снимок сравнения сохранён.", "success");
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

	const etaLabel = formatEtaRu(progress?.etaSeconds);
	const overlapWarning = regResult?.overlap?.warningRu ?? null;

	return (
		<div
			data-testid="cbct-compare-workspace"
			data-radiology-darkroom="true"
			className="flex-1 min-h-0 min-w-0 w-full h-full flex flex-col bg-[var(--bg)] text-[var(--ink)] overflow-hidden"
		>
			{/* Компактная верхняя панель управления */}
			<div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--line)] bg-[var(--paper-strong)]">
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<DenteSegmented<CompareViewMode>
						size="sm"
						value={viewMode}
						onChange={setViewMode}
						ariaLabel="Режим сравнения срезов КТ"
						options={COMPARE_VIEW_MODE_OPTIONS}
					/>
					{viewMode === "flicker" && afterVolume && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={flickerPlaying ? <Pause /> : <Play />}
							onClick={() => setFlickerPlaying((prev) => !prev)}
							data-testid="cbct-compare-flicker-toggle-btn"
						>
							{flickerPlaying ? "Пауза" : "Чередовать"}
						</DenteButton>
					)}
					{viewMode === "flicker" && afterVolume && !flickerPlaying && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setFlickerPhase((prev) => (prev === "before" ? "after" : "before"))}
							data-testid="cbct-compare-flicker-step-btn"
						>
							{flickerPhase === "before" ? "Показать «после»" : "Показать «до»"}
						</DenteButton>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{afterVolume && regState !== "running" && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<FolderOpen />}
							onClick={() => setIsPickerOpen(true)}
							data-testid="cbct-compare-change-second-btn"
						>
							Сменить вторую КТ
						</DenteButton>
					)}
					{regState === "running" ? null : afterVolume ? (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							leftIcon={<GitCompareArrows />}
							onClick={() => {
								void handleRunRegistration();
							}}
							data-testid="cbct-compare-align-btn"
						>
							Совместить КТ
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							leftIcon={<FolderOpen />}
							onClick={() => setIsPickerOpen(true)}
							data-testid="cbct-compare-open-second-btn"
						>
							Открыть вторую КТ
						</DenteButton>
					)}
				</div>
			</div>

			{/* Единственная полоса прогресса с шагом и ETA */}
			{progress && (regState === "running" || regState === "aborted") && (
				<div
					data-testid="cbct-compare-progress-bar"
					className="shrink-0 flex flex-wrap items-center gap-3 px-3 py-2 border-b border-[var(--line)] bg-[var(--paper-soft)]"
				>
					<div className="flex-1 min-w-[200px]">
						<DenteProgressBar
							valuePct={progress.progressPct}
							tone={regState === "aborted" ? "warning" : "primary"}
							label={etaLabel ? `${progress.stepLabelRu} · ${etaLabel}` : progress.stepLabelRu}
							showValue
						/>
					</div>
					{regState === "running" && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<Square />}
							onClick={handleStopRegistration}
							data-testid="cbct-compare-progress-stop-btn"
						>
							Остановить
						</DenteButton>
					)}
				</div>
			)}

			{/* Предупреждения совместимости и перекрытия (0px шума при норме) */}
			{(compatibilityWarnings.length > 0 || overlapWarning) && (
				<div
					role="status"
					data-testid="cbct-compare-warnings-banner"
					className="shrink-0 px-3 py-2 border-b border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40 space-y-1 text-xs text-[var(--ink)]"
				>
					{compatibilityWarnings.map((warn) => (
						<div key={warn.code} className="flex items-start gap-2">
							<AlertTriangle className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0 mt-0.5" />
							<span>{warn.messageRu}</span>
						</div>
					))}
					{overlapWarning && (
						<div className="flex items-start gap-2">
							<AlertTriangle className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0 mt-0.5" />
							<span>{overlapWarning}</span>
						</div>
					)}
				</div>
			)}

			{/* Основная область: вьюпорты + сводка костей и зубной формулы */}
			<div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
				<section className="flex-1 min-w-0 min-h-[300px] flex flex-col p-2.5 gap-2 overflow-hidden">
					{!beforeVolume ? (
						<DenteEmptyState
							title="Сначала откройте первую КТ"
							description="Первая КТ используется как снимок «до», после чего можно загрузить вторую КТ для сравнения."
							testId="cbct-compare-no-before-empty"
							className="flex-1"
						/>
					) : !afterVolume ? (
						<DenteEmptyState
							title="Вторая КТ ещё не выбрана"
							description="Открытая сейчас КТ — первая («до»). Выберите вторую КТ этого пациента («после»), чтобы совместить снимки и увидеть сдвиг костей и зубов."
							actionLabel="Открыть вторую КТ"
							actionIcon={<FolderOpen />}
							onAction={() => setIsPickerOpen(true)}
							testId="cbct-compare-empty-after"
							className="flex-1"
						/>
					) : (
						<>
							{/* Вьюпорты (4 режима) */}
							<div
								onWheel={handleViewportWheel}
								className={`flex-1 min-h-[240px] flex gap-2 ${
									viewMode === "side_by_side" ? "flex-col sm:flex-row" : "flex-col"
								}`}
							>
								{viewMode === "side_by_side" ? (
									<>
										<div
											data-testid="cbct-compare-viewport-before"
											className="relative flex-1 min-w-0 min-h-[200px] rounded-xl border border-[var(--line)] bg-black overflow-hidden flex items-center justify-center"
										>
											<canvas
												ref={beforeCanvasRef}
												className="max-w-full max-h-full w-auto h-full object-contain"
											/>
											<span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/15 text-[11px] font-medium text-sky-300">
												До
											</span>
											<span
												data-testid="cbct-compare-rmse-badge-before"
												className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/15 text-[11px] font-sans tabular-nums font-semibold text-slate-100"
											>
												{rmseBadgeText}
											</span>
										</div>
										<div
											data-testid="cbct-compare-viewport-after"
											className="relative flex-1 min-w-0 min-h-[200px] rounded-xl border border-[var(--line)] bg-black overflow-hidden flex items-center justify-center"
										>
											<canvas
												ref={afterCanvasRef}
												className="max-w-full max-h-full w-auto h-full object-contain"
											/>
											<span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/15 text-[11px] font-medium text-amber-300">
												{afterLabel ? `После · ${afterLabel}` : "После"}
											</span>
											<span
												data-testid="cbct-compare-rmse-badge-after"
												className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/15 text-[11px] font-sans tabular-nums font-semibold text-slate-100"
											>
												{rmseBadgeText}
											</span>
										</div>
									</>
								) : (
									<div
										data-testid="cbct-compare-viewport-composite"
										className="relative flex-1 min-w-0 min-h-[220px] rounded-xl border border-[var(--line)] bg-black overflow-hidden flex items-center justify-center"
									>
										<canvas
											ref={compositeCanvasRef}
											className="max-w-full max-h-full w-auto h-full object-contain"
										/>
										<span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/15 text-[11px] font-medium text-slate-100">
											{viewMode === "flicker"
												? flickerPhase === "before"
													? "По очереди: до"
													: "По очереди: после"
												: viewMode === "wipe"
													? `Шторка: ${wipePct}%`
													: "Наложение: до и после"}
										</span>
										<span
											data-testid="cbct-compare-rmse-badge-composite"
											className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-white/15 text-[11px] font-sans tabular-nums font-semibold text-slate-100"
										>
											{rmseBadgeText}
										</span>
										{viewMode === "overlay" && (
											<div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-2 px-2 py-1 rounded-md bg-slate-950/80 border border-white/10 text-[11px] text-slate-200">
												<span className="inline-flex items-center gap-1">
													<span className="w-2 h-2 rounded-full bg-sky-400 inline-block" />
													До
												</span>
												<span className="inline-flex items-center gap-1">
													<span className="w-2 h-2 rounded-full bg-amber-400 inline-block" />
													После
												</span>
												<span className="inline-flex items-center gap-1">
													<span className="w-2 h-2 rounded-full bg-[#e2dfd9] inline-block" />
													Совпало (кость)
												</span>
											</div>
										)}
										{sliceDiffMetrics && Number.isFinite(sliceDiffMetrics.rmseMm) && (
											<div className="pointer-events-none absolute bottom-2 right-2 px-2 py-1 rounded-md bg-slate-950/80 border border-white/10 text-[11px] font-sans tabular-nums text-slate-200">
												Прирост +{sliceDiffMetrics.maxGainMm.toFixed(1).replace(".", ",")} мм · Убыль {sliceDiffMetrics.maxResorptionMm.toFixed(1).replace(".", ",")} мм
											</div>
										)}
									</div>
								)}
							</div>

							{/* Синхронные ползунки среза и шторки */}
							<div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2">
								<DenteSlider
									label="Срез Z"
									min={0}
									max={Math.max(1, maxSliceIdx)}
									step={1}
									value={clampedSliceIdx}
									onChange={setSliceIndex}
									formatValue={(val) => `${Math.round(val) + 1} / ${maxSliceIdx + 1}`}
									testId="cbct-compare-slice-slider"
								/>
								{viewMode === "wipe" ? (
									<DenteSlider
										label="Шторка (до / после)"
										min={0}
										max={100}
										step={1}
										value={wipePct}
										onChange={setWipePct}
										unit="%"
										testId="cbct-compare-wipe-slider"
									/>
								) : (
									<div className="flex items-center justify-between text-xs text-[var(--ink-muted)] px-1">
										<span>Перекрытие областей</span>
										<DenteBadge
											tone={
												regResult?.overlap?.inField
													? "success"
													: regState === "done"
														? "warning"
														: "neutral"
											}
										>
											{regState === "done" && regResult?.overlap
												? `${Math.round(regResult.overlap.overlapRatioMin * 100)}%`
												: "Не оценено"}
										</DenteBadge>
									</div>
								)}
							</div>
						</>
					)}
				</section>

				{/* Правая колонка: сдвиг костей, зубная формула FDI и экспорт */}
				<aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--line)] bg-[var(--paper)] p-3 space-y-3 lg:overflow-y-auto min-w-0">
					{/* Сводка сдвига костей */}
					<div
						data-testid="cbct-compare-bone-summary"
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
					>
						<div className="flex items-center justify-between gap-2">
							<h3 className="m-0 text-xs font-semibold text-[var(--ink)]">Сдвиг костей</h3>
							{boneShiftSummary.rotationSummaryRu && (
								<span className="text-[11px] font-sans tabular-nums text-[var(--ink-muted)]">
									{boneShiftSummary.rotationSummaryRu}
								</span>
							)}
						</div>

						{!boneShiftSummary.hasAnyData ? (
							<p
								data-testid="cbct-compare-bone-empty"
								className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed"
							>
								{boneShiftSummary.emptyReasonRu}
							</p>
						) : (
							<ul className="m-0 p-0 list-none divide-y divide-[var(--line)] text-xs">
								{boneShiftSummary.rows.map((row) => (
									<li key={row.id} className="py-1.5 flex items-start justify-between gap-2">
										<div className="min-w-0">
											<div className="font-medium text-[var(--ink)]">{row.labelRu}</div>
											{(row.directionRu || row.noteRu) && (
												<div className="text-[11px] text-[var(--ink-muted)] break-words">
													{row.directionRu ?? row.noteRu}
												</div>
											)}
										</div>
										<span className="font-sans tabular-nums font-semibold text-[var(--ink)] shrink-0">
											{row.available && row.shiftMm !== null
												? `${row.shiftMm.toFixed(1).replace(".", ",")} мм`
												: "—"}
										</span>
									</li>
								))}
							</ul>
						)}
					</div>

					{/* Зубная формула смещения FDI 11–48 */}
					<CbctCompareToothChart
						displacements={toothMap}
						selectedToothFdi={selectedToothFdi}
						onSelectTooth={setSelectedToothFdi}
					/>

					{/* Экспорт PDF / PNG / CSV + Без имени пациента */}
					<div
						data-testid="cbct-compare-export-panel"
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5"
					>
						<h3 className="m-0 text-xs font-semibold text-[var(--ink)]">Экспорт отчёта</h3>
						<DenteSwitch
							size="sm"
							checked={anonymize}
							onCheckedChange={setAnonymize}
							label="Без имени пациента"
							description="Скрывает ФИО, дату рождения и номера исследований в отчёте, PNG и CSV"
							testId="cbct-compare-anon-switch"
						/>
						<div className="grid grid-cols-3 gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<Printer />}
								onClick={handleExportPdf}
								data-testid="cbct-compare-export-pdf-btn"
							>
								PDF
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<Download />}
								onClick={handleExportPng}
								data-testid="cbct-compare-export-png-btn"
							>
								PNG
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<FileSpreadsheet />}
								onClick={handleExportCsv}
								data-testid="cbct-compare-export-csv-btn"
							>
								CSV
							</DenteButton>
						</div>
					</div>
				</aside>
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
