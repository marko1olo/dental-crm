/**
 * useCbctCompareRegistration.ts — Хук состояния совмещения двух КТ, выбора области и отмен.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 / 0.4.12 (`cmp3d.pyd`, `compare.pyd`, `register.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { VolumeCompareMeta } from "../cbctVolumeCompare";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	formatRmseBadgeRu,
	runCompareRegistrationPipeline,
	type CompareProgressSnapshot,
	type CompareRegistrationOutput,
	type CompareRegistrationState,
	type CompareStudyMetaOverride,
} from "./cbctCompareEngine";
import {
	evaluateCompareStudyChecks,
	type CompareRegistrationRegion,
	type JawRegionLandmarks,
} from "./math/cbctCompareChecksAndJawShift";

export interface UseCbctCompareRegistrationParams {
	readonly beforeVolume: CbctVoxelVolume | null;
	readonly afterVolume: CbctVoxelVolume | null;
	readonly effectiveBeforeMeta: VolumeCompareMeta | null;
	readonly effectiveAfterMeta: VolumeCompareMeta | null;
	readonly beforeMetaOverride?: CompareStudyMetaOverride | null | undefined;
	readonly afterMetaOverride?: CompareStudyMetaOverride | null | undefined;
	readonly beforeLandmarks?: JawRegionLandmarks | null | undefined;
	readonly afterLandmarks?: JawRegionLandmarks | null | undefined;
	readonly initialRegistrationRegion?: CompareRegistrationRegion | undefined;
	readonly skipVolumetricRefine?: boolean | undefined;
	readonly onMissingAfterVolume: () => void;
}

export interface RunCompareRegistrationCallParams {
	readonly beforeVolume: CbctVoxelVolume;
	readonly afterVolume: CbctVoxelVolume;
	readonly beforeMetaOverride?: CompareStudyMetaOverride | null | undefined;
	readonly afterMetaOverride?: CompareStudyMetaOverride | null | undefined;
	readonly effectiveBeforeMeta: VolumeCompareMeta | null;
	readonly effectiveAfterMeta: VolumeCompareMeta | null;
	readonly registrationRegion: CompareRegistrationRegion;
	readonly beforeLandmarks?: JawRegionLandmarks | null | undefined;
	readonly afterLandmarks?: JawRegionLandmarks | null | undefined;
	readonly skipVolumetricRefine: boolean;
	readonly signal: AbortSignal;
	readonly onProgress: (snap: CompareProgressSnapshot) => void;
}

export function buildCompareRegistrationRequest(params: RunCompareRegistrationCallParams) {
	return {
		beforeVolume: params.beforeVolume,
		afterVolume: params.afterVolume,
		beforeMeta: params.beforeMetaOverride ?? params.effectiveBeforeMeta,
		afterMeta: params.afterMetaOverride ?? params.effectiveAfterMeta,
		registrationRegion: params.registrationRegion,
		beforeLandmarks: params.beforeLandmarks ?? null,
		afterLandmarks: params.afterLandmarks ?? null,
		skipVolumetricRefine: params.skipVolumetricRefine,
		signal: params.signal,
		onProgress: params.onProgress,
	};
}

export function useCbctCompareRegistration({
	beforeVolume,
	afterVolume,
	effectiveBeforeMeta,
	effectiveAfterMeta,
	beforeMetaOverride,
	afterMetaOverride,
	beforeLandmarks,
	afterLandmarks,
	initialRegistrationRegion = "skull",
	skipVolumetricRefine = false,
	onMissingAfterVolume,
}: UseCbctCompareRegistrationParams) {
	const [registrationRegion, setRegistrationRegionState] = useState<CompareRegistrationRegion>(
		initialRegistrationRegion,
	);
	const [regState, setRegState] = useState<CompareRegistrationState>("idle");
	const [regResult, setRegResult] = useState<CompareRegistrationOutput | null>(null);
	const [progress, setProgress] = useState<CompareProgressSnapshot | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	// Honest guard: if `regResult` came from a different region or study pair, never display stale RMSE badge!
	const effectiveRegResult =
		regResult &&
		regResult.registrationRegion !== undefined &&
		regResult.registrationRegion !== registrationRegion
			? null
			: regResult;
	const effectiveRegState: CompareRegistrationState =
		regState === "done" && effectiveRegResult === null ? "idle" : regState;

	useEffect(() => {
		return () => {
			abortRef.current?.abort("unmount");
		};
	}, []);

	const resetRegistration = useCallback((reason = "replaced_second_study") => {
		abortRef.current?.abort(reason);
		abortRef.current = null;
		setRegState("idle");
		setRegResult(null);
		setProgress(null);
	}, []);

	const setRegistrationRegion = useCallback(
		(nextRegion: CompareRegistrationRegion) => {
			setRegistrationRegionState((prev) => {
				if (prev === nextRegion) return prev;
				return nextRegion;
			});
			if (abortRef.current) {
				abortRef.current.abort("region_changed");
				abortRef.current = null;
			}
			setRegState((prev) => (prev === "idle" ? prev : "idle"));
			setRegResult(null);
			setProgress(null);
		},
		[],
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
			onMissingAfterVolume();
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
			const res = await runCompareRegistrationPipeline(
				buildCompareRegistrationRequest({
					beforeVolume,
					afterVolume,
					beforeMetaOverride,
					afterMetaOverride,
					effectiveBeforeMeta,
					effectiveAfterMeta,
					registrationRegion,
					beforeLandmarks,
					afterLandmarks,
					skipVolumetricRefine,
					signal: ctrl.signal,
					onProgress: (snap) => {
						if (!ctrl.signal.aborted && abortRef.current === ctrl) {
							setProgress(snap);
						}
					},
				}),
			);
			if (abortRef.current !== ctrl) return;
			if (ctrl.signal.aborted || res.aborted) {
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
	}, [
		afterLandmarks,
		afterMetaOverride,
		afterVolume,
		beforeLandmarks,
		beforeMetaOverride,
		beforeVolume,
		effectiveAfterMeta,
		effectiveBeforeMeta,
		onMissingAfterVolume,
		registrationRegion,
		skipVolumetricRefine,
	]);

	const compatibilityWarnings = useMemo(() => {
		if (!beforeVolume || !afterVolume) return [];
		if (effectiveRegResult?.checks && effectiveRegState === "done") return effectiveRegResult.checks;
		return evaluateCompareStudyChecks(effectiveBeforeMeta, effectiveAfterMeta);
	}, [afterVolume, beforeVolume, effectiveAfterMeta, effectiveBeforeMeta, effectiveRegResult, effectiveRegState]);

	const rmseBadgeText = formatRmseBadgeRu(effectiveRegState, effectiveRegResult?.rmseMm ?? null);
	const overlapWarning = effectiveRegResult?.overlap?.warningRu ?? null;

	return {
		registrationRegion,
		setRegistrationRegion,
		regState: effectiveRegState,
		regResult: effectiveRegResult,
		progress,
		compatibilityWarnings,
		rmseBadgeText,
		overlapWarning,
		resetRegistration,
		handleRunRegistration,
		handleStopRegistration,
	};
}
