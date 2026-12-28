/**
 * useCbctInitialScoutActions.ts — Состояние, сброс при смене исследования, отмена запросов
 * и сетевые действия панели первичного разбора КЛКТ.
 */

import { generateUuidV7 } from "@dental/shared";
import {
	cbctOneShotScoutVerdictSchema,
	type BackgroundSlicerSliceCount,
	type BackgroundSlicerStepMm,
	type CbctOneShotScoutVerdictV1,
	type ImplantSlicerProposalV1,
} from "@dental/shared/radiology";
import { useCallback, useEffect, useRef, useState } from "react";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { runOffscreenBackgroundVoxelSlicer } from "../../../../workers";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { loadDoctorCbctSettings } from "../../cbctLutMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	applyOneShotScoutVerdictWithGuard,
	buildCbctOneShotScoutCollage,
} from "../../scout/cbctOneShotScoutCollageBuilder";
import { buildOpgMultimodalBatch } from "../../scout/opgMultimodalBatchBuilder";
import {
	INITIAL_SCOUT_RESPONSE_SCHEMA,
	buildOpgBatchViewState,
	formatSliceCountRu,
	resolveBackgroundSlicerOutcome,
	type FailedScoutAction,
	type LocalSlicerMeasurementState,
	type OpgBatchDisplayState,
} from "./cbctInitialScoutHelpers";

export interface UseCbctInitialScoutActionsParams {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly jawType: "maxilla" | "mandible";
	readonly activeToothFdi?: string | number | undefined;
	readonly onApplyArchCurve?: ((arch: DentalArchCurve) => void) | undefined;
}

export function useCbctInitialScoutActions({
	volume,
	studyId,
	patientId,
	archCurve,
	jawType,
	activeToothFdi,
	onApplyArchCurve,
}: UseCbctInitialScoutActionsParams) {
	const [isRunningScout, setIsRunningScout] = useState(false);
	const [isRunningOpg, setIsRunningOpg] = useState(false);
	const [isRunningSlicer, setIsRunningSlicer] = useState(false);

	const [scoutVerdict, setScoutVerdict] = useState<CbctOneShotScoutVerdictV1 | null>(null);
	const [scoutUsedServerVerdict, setScoutUsedServerVerdict] = useState(false);
	const [opgResult, setOpgResult] = useState<OpgBatchDisplayState | null>(null);
	const [slicerProposal, setSlicerProposal] = useState<ImplantSlicerProposalV1 | null>(null);
	const [localSlicerMeasurement, setLocalSlicerMeasurement] = useState<LocalSlicerMeasurementState | null>(null);
	const [statusNoticeRu, setStatusNoticeRu] = useState<string | null>(null);
	const [errorNoticeRu, setErrorNoticeRu] = useState<string | null>(null);
	const [failedAction, setFailedAction] = useState<FailedScoutAction>(null);

	const [doctorDefaults] = useState(() => loadDoctorCbctSettings());
	const [sliceCount, setSliceCount] = useState<BackgroundSlicerSliceCount>(
		() => (doctorDefaults.crossSectionCount ?? 9) as BackgroundSlicerSliceCount,
	);
	const [stepMm, setStepMm] = useState<BackgroundSlicerStepMm>(
		() => (doctorDefaults.crossSectionStepMm ?? 1.5) as BackgroundSlicerStepMm,
	);

	const abortRef = useRef<AbortController | null>(null);
	const activeScopeKey = `${patientId ?? ""}|${studyId ?? ""}|${volume?.id ?? ""}`;
	const prevScopeKeyRef = useRef<string>(activeScopeKey);

	useEffect(() => {
		if (prevScopeKeyRef.current !== activeScopeKey) {
			prevScopeKeyRef.current = activeScopeKey;
			abortRef.current?.abort();
			abortRef.current = null;
			setIsRunningScout(false);
			setIsRunningOpg(false);
			setIsRunningSlicer(false);
			setScoutVerdict(null);
			setScoutUsedServerVerdict(false);
			setOpgResult(null);
			setSlicerProposal(null);
			setLocalSlicerMeasurement(null);
			setStatusNoticeRu(null);
			setErrorNoticeRu(null);
			setFailedAction(null);
		}
	}, [activeScopeKey]);

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	const beginRequest = useCallback((): AbortController => {
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setIsRunningScout(false);
		setIsRunningOpg(false);
		setIsRunningSlicer(false);
		setErrorNoticeRu(null);
		setFailedAction(null);
		return controller;
	}, []);

	const parsedToothFdi = ((): number | null => {
		const fallbackAnchor = archCurve?.anchors?.[Math.floor((archCurve.anchors.length || 1) / 2)]?.toothFdi;
		const candidate = activeToothFdi ? String(activeToothFdi) : fallbackAnchor;
		if (!candidate) return null;
		const raw = typeof activeToothFdi === "number" ? activeToothFdi : Number.parseInt(String(candidate), 10);
		return Number.isFinite(raw) && raw >= 11 && raw <= 85 ? raw : null;
	})();

	const handleRunInitialScout = useCallback(async () => {
		if (!volume || volume.isDisposed) return;
		const controller = beginRequest();
		setIsRunningScout(true);
		setStatusNoticeRu(null);

		try {
			const built = buildCbctOneShotScoutCollage(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
				...(jawType === "maxilla" && archCurve ? { existingMaxillaArch: archCurve } : {}),
				...(jawType === "mandible" && archCurve ? { existingMandibleArch: archCurve } : {}),
			});

			let verdict: CbctOneShotScoutVerdictV1 | null = null;
			let usedServer = false;
			let notice: string | null = null;
			let retryAction: FailedScoutAction = null;

			try {
				const res = await fetch("/api/imaging/cbct/initial-scout", {
					method: "POST",
					signal: controller.signal,
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify(built.request),
				});

				if (res.ok) {
					const rawJson: unknown = unwrapApiEnvelope(await res.json());
					const parsed = INITIAL_SCOUT_RESPONSE_SCHEMA.safeParse(rawJson);
					if (parsed.success) {
						verdict = parsed.data.verdict;
						usedServer = true;
						if (parsed.data.degradedFallback && parsed.data.degradedReasonRu) {
							notice = parsed.data.degradedReasonRu;
						}
					} else {
						notice = "Ответ сервиса оказался неполным — дуги построены локально по плотности кости.";
						retryAction = "scout";
					}
				} else {
					notice = "Сервис разбора временно недоступен — дуги построены локально по плотности кости. Данные не изменены.";
					retryAction = "scout";
				}
			} catch (err: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: initial-scout fallback to local analytics", err);
				notice = "Нет связи с сервером разбора — дуги построены локально по плотности кости. Данные не изменены.";
				retryAction = "scout";
			}

			if (!verdict) {
				verdict = cbctOneShotScoutVerdictSchema.parse({
					jawTopologyDetected: built.request.analyticsDraft.jawTopology,
					isEdentulousMaxilla: built.request.analyticsDraft.isEdentulousMaxilla,
					isEdentulousMandible: built.request.analyticsDraft.isEdentulousMandible,
					archPointsMaxilla5: built.request.analyticsDraft.archPointsMaxilla5Norm,
					archPointsMandible5: built.request.analyticsDraft.archPointsMandible5Norm,
					zCorrectionMaxillaMm: 0,
					zCorrectionMandibleMm: 0,
					teeth: [],
					edentulousSegments: {
						maxillaZones: built.request.analyticsDraft.isEdentulousMaxilla ? ["Полная адентия ВЧ"] : [],
						mandibleZones: built.request.analyticsDraft.isEdentulousMandible ? ["Полная адентия НЧ"] : [],
						implantTargetsFdi: [],
					},
					backgroundSlicerTargets: [],
					draftTreatmentPlanCandidates: [],
					uncertainQuestionsRu: [],
					clinicalSummaryRu: "Дуги построены по костным ориентирам. Проверьте положение точек вручную.",
				});
			}

			const guarded = applyOneShotScoutVerdictWithGuard({
				volume,
				maxillaArch: built.maxillaArch,
				mandibleArch: built.mandibleArch,
				verdict,
				maxillaBoundsMm: built.request.maxillaBoundsMm,
				mandibleBoundsMm: built.request.mandibleBoundsMm,
			});

			setScoutVerdict(guarded.guardedVerdict);
			setScoutUsedServerVerdict(usedServer);
			setStatusNoticeRu(notice);
			setFailedAction(retryAction);
			onApplyArchCurve?.(jawType === "maxilla" ? guarded.maxillaArch : guarded.mandibleArch);
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.error("CbctInitialScoutPanel: scout build failed", err);
			setErrorNoticeRu("Не удалось разобрать исследование. Снимок остался без изменений — нажмите «Повторить».");
			setFailedAction("scout");
		} finally {
			if (abortRef.current === controller) {
				setIsRunningScout(false);
			}
		}
	}, [volume, studyId, patientId, jawType, archCurve, onApplyArchCurve, beginRequest]);

	const handleRunOpgBatch = useCallback(async () => {
		if (!volume || volume.isDisposed) return;
		const controller = beginRequest();
		setIsRunningOpg(true);
		setStatusNoticeRu(null);

		try {
			const built = buildCbctOneShotScoutCollage(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
			});
			const batchReq = buildOpgMultimodalBatch(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
				maxillaArch: built.maxillaArch,
				mandibleArch: built.mandibleArch,
			});

			const res = await fetch("/api/imaging/cbct/opg-multimodal-batch", {
				method: "POST",
				signal: controller.signal,
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(batchReq),
			});

			if (!res.ok) {
				setOpgResult(null);
				setErrorNoticeRu(
					`Сервис анализа панорамных слоёв временно недоступен. Подготовлено: ${formatSliceCountRu(batchReq.frames.length)}. Снимок не изменён — нажмите «Повторить».`,
				);
				setFailedAction("opg");
				return;
			}
			const rawJson: unknown = unwrapApiEnvelope(await res.json());
			const viewState = buildOpgBatchViewState(rawJson, batchReq.frames.length);
			if (!viewState) {
				setOpgResult(null);
				setErrorNoticeRu(
					`Не удалось прочитать ответ анализа. Подготовлено: ${formatSliceCountRu(batchReq.frames.length)}. Снимок не изменён — нажмите «Повторить».`,
				);
				setFailedAction("opg");
				return;
			}
			setOpgResult(viewState);
			if (viewState.degradedFallback && viewState.degradedReasonRu) {
				setStatusNoticeRu(viewState.degradedReasonRu);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.warn("CbctInitialScoutPanel: opg batch request failed", err);
			setErrorNoticeRu("Не удалось проанализировать слои панорамы. Снимок не изменён — нажмите «Повторить».");
			setFailedAction("opg");
		} finally {
			if (abortRef.current === controller) {
				setIsRunningOpg(false);
			}
		}
	}, [volume, studyId, patientId, beginRequest]);

	const handleRunBackgroundSlicer = useCallback(async () => {
		if (!volume || volume.isDisposed || !archCurve) return;
		if (parsedToothFdi === null) {
			setErrorNoticeRu("Выберите зуб на срезе, чтобы нарезать поперечные срезы.");
			setFailedAction(null);
			return;
		}
		const controller = beginRequest();
		setIsRunningSlicer(true);
		setStatusNoticeRu(null);
		setSlicerProposal(null);
		setLocalSlicerMeasurement(null);

		try {
			let slicerReq: Awaited<ReturnType<typeof runOffscreenBackgroundVoxelSlicer>>;
			try {
				slicerReq = await runOffscreenBackgroundVoxelSlicer({
					volume,
					archCurve,
					toothFdi: parsedToothFdi,
					sliceCount,
					stepMm,
					...(studyId ? { studyId } : {}),
					signal: controller.signal,
				});
			} catch (slicerErr: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: background slicer failed", slicerErr);
				setSlicerProposal(null);
				setLocalSlicerMeasurement(null);
				setErrorNoticeRu("Не удалось нарезать поперечные срезы. Снимок не изменён — нажмите «Повторить».");
				setFailedAction("slicer");
				return;
			}

			try {
				const res = await fetch("/api/imaging/cbct/background-slicer-propose", {
					method: "POST",
					signal: controller.signal,
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify(slicerReq),
				});

				const rawJson: unknown = res.ok ? unwrapApiEnvelope(await res.json()) : null;
				const outcome = resolveBackgroundSlicerOutcome({
					ok: res.ok,
					rawJson,
					toothFdi: parsedToothFdi,
					sliceCount,
					stepMm,
					slices: slicerReq.slices,
				});

				if (outcome.kind === "server_proposal") {
					setSlicerProposal(outcome.proposal);
					setLocalSlicerMeasurement(null);
					if (outcome.statusNoticeRu) setStatusNoticeRu(outcome.statusNoticeRu);
				} else {
					setSlicerProposal(null);
					setLocalSlicerMeasurement(outcome.localMeasurement);
					setErrorNoticeRu(outcome.errorNoticeRu);
					setFailedAction("slicer");
				}
			} catch (netErr: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: slicer proposal request failed", netErr);
				const outcome = resolveBackgroundSlicerOutcome({
					ok: false,
					rawJson: null,
					toothFdi: parsedToothFdi,
					sliceCount,
					stepMm,
					slices: slicerReq.slices,
				});
				setSlicerProposal(null);
				setLocalSlicerMeasurement(outcome.kind === "local_only" ? outcome.localMeasurement : null);
				setErrorNoticeRu(outcome.errorNoticeRu ?? "Сервис подбора имплантата временно недоступен. Нажмите «Повторить».");
				setFailedAction("slicer");
			}
		} finally {
			if (abortRef.current === controller) {
				setIsRunningSlicer(false);
			}
		}
	}, [volume, archCurve, parsedToothFdi, sliceCount, stepMm, studyId, beginRequest]);

	const handleRetryFailedAction = useCallback(() => {
		if (failedAction === "scout") void handleRunInitialScout();
		else if (failedAction === "opg") void handleRunOpgBatch();
		else if (failedAction === "slicer") void handleRunBackgroundSlicer();
	}, [failedAction, handleRunInitialScout, handleRunOpgBatch, handleRunBackgroundSlicer]);

	const isEdentulousAny = Boolean(scoutVerdict?.isEdentulousMaxilla || scoutVerdict?.isEdentulousMandible);
	const canRetry =
		failedAction !== null &&
		Boolean(volume) &&
		(failedAction !== "slicer" || (Boolean(archCurve) && parsedToothFdi !== null));

	return {
		isRunningScout,
		isRunningOpg,
		isRunningSlicer,
		scoutVerdict,
		scoutUsedServerVerdict,
		opgResult,
		slicerProposal,
		localSlicerMeasurement,
		statusNoticeRu,
		errorNoticeRu,
		sliceCount,
		setSliceCount,
		stepMm,
		setStepMm,
		parsedToothFdi,
		isEdentulousAny,
		canRetry,
		handleRunInitialScout,
		handleRunOpgBatch,
		handleRunBackgroundSlicer,
		handleRetryFailedAction,
	};
}
