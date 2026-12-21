import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import { clientLogger } from "../../../services/logging/clientLogger";
import { SoundFeedbackService } from "../../../services/audio/SoundFeedbackService";
import { UnifiedAudioClient, parseDentalVoiceSpeech } from "../../../services/voice";
import { isDemoShowcaseMode, isDemoPatientId } from "../../../lib/demoMode.js";
import {
	loadLatestCephalometricStudy,
	saveCephalometricAnalysisToEmr,
	fetchPatientCephalometricStudyFromApi,
} from "../../orthodontics/cephalometricPersistence";
import { subscribeCephSyncChannel } from "../../orthodontics/cephStudioSyncChannel";
import {
	SAMPLE_TRG_CEPHALOGRAM_URL,
	type XrayFilterMode,
} from "../../orthodontics/CephalometricCanvas";
import {
	cephAiInferenceService,
	detectOptimalCephBackend,
	resolveCephBackendDisplay,
	type CephAiBackendPreference,
	type CephBackendInfo,
	type CephHybridFallbackMode,
} from "../../orthodontics/cephAiInferenceService";
import {
	calculateCephalometrics,
	generateConsultationNoteWithoutCeph,
	CEPHALOMETRIC_LANDMARKS,
	DEFAULT_CEPH_LANDMARKS_PRESET,
	type LandmarkKey,
	type LandmarkMap,
	type Point2D,
} from "../../orthodontics/cephalometricMath";
import {
	executeSaveConsultationWithoutCeph,
	executeOpenPopoutStudio,
} from "./cephConsultationPersistence";
import { useVisitStore } from "../../../store/visitStore";
import type {
	CephalometricAnalysisModalProps,
	CephAiStats,
	CephTabId,
	CephMobileViewId,
} from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { resolveValidTrgScaleMmPerPixel } from "./trgImageCalibration";
import {
	DRAFT_PLACEMENT_NOTICE_RU,
	resolveCephFacing,
	runContourDraftAutoAlignFromImageUrl,
	type CephContourLandmarkAssessment,
} from "./cephContourAutoAlign";

function resolveInitialCephScale(
	explicitScale: number | undefined,
	explicitImageUrl: string | undefined,
	savedStudy: ReturnType<typeof loadLatestCephalometricStudy>,
): number | undefined {
	const validExplicit = resolveValidTrgScaleMmPerPixel(explicitScale);
	if (validExplicit !== undefined) return validExplicit;
	// Never inherit a previous study's scale onto a different uncalibrated image.
	if (explicitImageUrl && explicitImageUrl !== savedStudy?.imageUrl) {
		return undefined;
	}
	return resolveValidTrgScaleMmPerPixel(savedStudy?.scaleMmPerPixel);
}

export function useCephLandmarks({
	isOpen,
	onClose,
	patientId,
	patientName,
	initialImageUrl,
	initialScaleMmPerPixel,
	initialImageSide,
	initialTab,
	onInsertToProtocol,
	onApplyAnalysis,
}: CephalometricAnalysisModalProps) {
	const isDemoSession = useMemo(
		() => isDemoShowcaseMode() || isDemoPatientId(patientId || ""),
		[patientId],
	);

	const latestSavedStudy = useMemo(() => {
		if (patientId) {
			return loadLatestCephalometricStudy(patientId);
		}
		return null;
	}, [patientId]);

	const [activeTab, setActiveTab] = useState<CephTabId>(initialTab ?? "landmarks");
	const [mobileView, setMobileView] = useState<CephMobileViewId>(initialTab ? initialTab : "canvas");

	const [imageUrl, setImageUrl] = useState<string | null>(
		() => initialImageUrl ?? latestSavedStudy?.imageUrl ?? null,
	);
	const [landmarks, setLandmarks] = useState<LandmarkMap>(() => {
		if (latestSavedStudy?.landmarks && Object.keys(latestSavedStudy.landmarks).length > 0) {
			return latestSavedStudy.landmarks;
		}
		if (initialImageUrl && isDemoSession) {
			return DEFAULT_CEPH_LANDMARKS_PRESET;
		}
		return {};
	});
	const [activeTargetKey, setActiveTargetKey] = useState<LandmarkKey | null>(
		() => (initialImageUrl || latestSavedStudy?.imageUrl) ? "S" : null,
	);
	const manualLandmarkKeysRef = useRef<Set<LandmarkKey>>(
		new Set(
			latestSavedStudy?.landmarks
				? (Object.keys(latestSavedStudy.landmarks) as LandmarkKey[])
				: [],
		),
	);
	const [isContourAligning, setIsContourAligning] = useState<boolean>(false);
	const [contourAssessments, setContourAssessments] = useState<
		Partial<Record<LandmarkKey, CephContourLandmarkAssessment>> | null
	>(null);
	const [contourDraftNoticeRu, setContourDraftNoticeRu] = useState<string | null>(null);

	const isImageLoaded = Boolean(imageUrl);
	const [filterMode, setFilterMode] = useState<XrayFilterMode>("normal");
	const [brightness, setBrightness] = useState<number>(100);
	const [contrast, setContrast] = useState<number>(100);
	const [showPolygon, setShowPolygon] = useState<boolean>(true);
	const [showPlanes, setShowPlanes] = useState<boolean>(true);
	const [showLabels, setShowLabels] = useState<boolean>(true);
	const validInitialScale = resolveValidTrgScaleMmPerPixel(initialScaleMmPerPixel);
	const [scaleMmPerPixel, setScaleMmPerPixel] = useState<number | undefined>(() =>
		resolveInitialCephScale(initialScaleMmPerPixel, initialImageUrl, latestSavedStudy),
	);
	const [isVoiceListening, setIsVoiceListening] = useState<boolean>(false);
	const [voiceInterimText, setVoiceInterimText] = useState<string>("");
	const [copied, setCopied] = useState<boolean>(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (copyTimerRef.current) {
				clearTimeout(copyTimerRef.current);
			}
		};
	}, []);

	// Реактивная гидратация ТРГ-исследования из PostgreSQL 18
	useEffect(() => {
		if (!patientId || !isOpen) return;
		let isCancelled = false;
		void fetchPatientCephalometricStudyFromApi(patientId).then((serverStudy) => {
			if (isCancelled || !serverStudy) return;
			if (serverStudy.imageUrl && !imageUrl) {
				setImageUrl(serverStudy.imageUrl);
			}
			const serverLandmarks = serverStudy.landmarks;
			if (serverLandmarks && Object.keys(serverLandmarks).length > 0) {
				setLandmarks((prev) => (Object.keys(prev).length === 0 ? serverLandmarks : prev));
			}
			const serverScale = resolveValidTrgScaleMmPerPixel(serverStudy.scaleMmPerPixel);
			const canApplyServerScale =
				validInitialScale === undefined &&
				(!initialImageUrl || serverStudy.imageUrl === initialImageUrl);
			if (canApplyServerScale && serverScale !== undefined) {
				setScaleMmPerPixel(serverScale);
			}
		});
		return () => {
			isCancelled = true;
		};
	}, [patientId, isOpen, imageUrl, initialImageUrl, validInitialScale]);

	// DEF-ORTHO-SEV1-04 (Мандаты 8zq, 8bn): Сброс и перезагрузка состояния при смене patientId / снимка / калибровки
	const lastPatientIdRef = useRef<string | undefined>(patientId);
	const lastInitialImageUrlRef = useRef<string | undefined>(initialImageUrl);
	const lastInitialScaleRef = useRef<number | undefined>(validInitialScale);
	useEffect(() => {
		const patientChanged = lastPatientIdRef.current !== patientId;
		const imageChanged = lastInitialImageUrlRef.current !== initialImageUrl;
		const scaleChanged = lastInitialScaleRef.current !== validInitialScale;
		if (!patientChanged && !imageChanged && !scaleChanged) return;

		lastPatientIdRef.current = patientId;
		lastInitialImageUrlRef.current = initialImageUrl;
		lastInitialScaleRef.current = validInitialScale;

		if (patientChanged) {
			const localStudy = patientId ? loadLatestCephalometricStudy(patientId) : null;
			setImageUrl(initialImageUrl ?? localStudy?.imageUrl ?? null);
			setLandmarks(localStudy?.landmarks ?? {});
			manualLandmarkKeysRef.current = new Set(
				localStudy?.landmarks ? (Object.keys(localStudy.landmarks) as LandmarkKey[]) : [],
			);
			setContourAssessments(null);
			setContourDraftNoticeRu(null);
			setLastRunBackend(null);
			setScaleMmPerPixel(resolveInitialCephScale(initialScaleMmPerPixel, initialImageUrl, localStudy));
			return;
		}
		if (imageChanged) {
			setImageUrl(initialImageUrl ?? latestSavedStudy?.imageUrl ?? null);
			manualLandmarkKeysRef.current = new Set();
			setContourAssessments(null);
			setContourDraftNoticeRu(null);
			setLastRunBackend(null);
		}
		if (imageChanged || scaleChanged) {
			setScaleMmPerPixel(resolveInitialCephScale(initialScaleMmPerPixel, initialImageUrl, latestSavedStudy));
		}
	}, [patientId, initialImageUrl, initialScaleMmPerPixel, validInitialScale, latestSavedStudy]);

	const [aiBackendPref, setAiBackendPref] = useState<CephAiBackendPreference>("auto");
	const [isAiInferring, setIsAiInferring] = useState<boolean>(false);
	const [aiStats, setAiStats] = useState<CephAiStats | null>(() => {
		if (latestSavedStudy?.isCalibratedFallback !== undefined) {
			return {
				latencyMs: latestSavedStudy.latencyMs ?? 15,
				placedCount: latestSavedStudy.placedCount ?? 0,
				isCalibratedFallback: Boolean(latestSavedStudy.isCalibratedFallback),
			};
		}
		return null;
	});
	const [detectedBackend, setDetectedBackend] = useState<CephBackendInfo | null>(null);
	const [lastRunBackend, setLastRunBackend] = useState<{
		readonly backend: string;
		readonly fallbackUsed?: CephHybridFallbackMode | undefined;
	} | null>(null);

	useEffect(() => {
		if (!isOpen) return;
		setDetectedBackend(detectOptimalCephBackend(aiBackendPref));
	}, [isOpen, aiBackendPref]);

	const backendDisplay = useMemo(
		() => resolveCephBackendDisplay(lastRunBackend?.backend ?? detectedBackend?.backend, lastRunBackend?.fallbackUsed),
		[lastRunBackend, detectedBackend],
	);

	const aiBackendBadge = backendDisplay.badge;
	const aiBackendLabel = backendDisplay.label;

	const handleRunAiAutoPlacement = useCallback(async () => {
		const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId || "");
		if (!imageUrl && !isDemo) {
			showToast(
				"Для применения анатомического шаблона нормы необходимо загрузить снимок ТРГ пациента",
				"warning",
			);
			return;
		}

		const targetUrl = imageUrl || (isDemo ? SAMPLE_TRG_CEPHALOGRAM_URL : null);
		if (!targetUrl) {
			showToast("Снимок ТРГ отсутствует. Загрузите снимок пациента.", "warning");
			return;
		}

		if (!imageUrl && isDemo) {
			setImageUrl(targetUrl);
		}
		setIsAiInferring(true);
		try {
			const result = await cephAiInferenceService.runInference(targetUrl, {
				backend: aiBackendPref,
				allowFallback: isDemo,
				facing: resolveCephFacing(initialImageSide),
			});
			setLandmarks(result.landmarks);
			setActiveTargetKey(null);
			setLastRunBackend({
				backend: result.backend,
				fallbackUsed: result.fallbackUsed,
			});
			const count = Object.keys(result.landmarks).length;
			setAiStats({
				latencyMs: result.latencyMs,
				placedCount: count,
				isCalibratedFallback: result.isCalibratedFallback,
			});
			const firstWarning = result.warningsRu?.[0];
			if (result.fallbackUsed === "full_oraxis_low_conf") {
				setContourDraftNoticeRu(
					firstWarning ??
						"Качество или область обзора снимка не подходят для автоматического анализа — подставлен шаблон, проверьте все точки.",
				);
				showToast(
					firstWarning ??
						`Анализ снимка не прошёл проверку качества: подставлен анатомический шаблон (${count} ориентиров). Проверьте все точки вручную.`,
					"warning",
				);
			} else if (result.fallbackUsed === "partial_oraxis_point_fallback") {
				const replacedCount = result.replacedKeys?.length ?? 0;
				setContourDraftNoticeRu(
					firstWarning ??
						`Часть ориентиров (${replacedCount}) подставлена по шаблону — проверьте их положение.`,
				);
				void SoundFeedbackService.getInstance().playActionSuccess();
				showToast(
					firstWarning ??
						`Анализ снимка выполнен: ${count} ориентиров расставлены, из них ${replacedCount} подставлены по шаблону. Проверьте отмеченные точки.`,
					"info",
				);
			} else if (result.engineUnavailable) {
				setContourDraftNoticeRu(
					firstWarning ??
						"Анализ снимка недоступен в этом браузере — применён анатомический шаблон, проверьте точки вручную.",
				);
				showToast(
					firstWarning ??
						`Анализ снимка недоступен в этом браузере. Применён анатомический шаблон (${count} ориентиров) — проверьте точки по снимку.`,
					"info",
				);
			} else if (result.backend === "hybrid_cepha29_oraxis") {
				void SoundFeedbackService.getInstance().playActionSuccess();
				const flipNote = result.autoFlipTriggered ? " Снимок автоматически отражён." : "";
				showToast(
					`Анализ снимка завершён: расставлено ${count} ориентиров.${flipNote} Проверьте точки на снимке.`,
					"success",
				);
			} else {
				void SoundFeedbackService.getInstance().playActionSuccess();
				showToast(
					`Применён анатомический шаблон нормы: ${count} ориентиров расставлены по I классу. Проверьте точки по снимку.`,
					"success",
				);
			}
		} catch (err) {
			clientLogger.warn("[CephModal] Failed to apply cephalometric template or analysis", err, {
				module: "CephModal",
			});
			showToast(
				`Не удалось выполнить анализ снимка или применить шаблон: ${err instanceof Error ? err.message : String(err)}`,
				"error",
			);
		} finally {
			setIsAiInferring(false);
		}
	}, [imageUrl, aiBackendPref, patientId, initialImageSide]);

	const analysis = useMemo(
		() => calculateCephalometrics(landmarks, resolveValidTrgScaleMmPerPixel(scaleMmPerPixel) ?? 0),
		[landmarks, scaleMmPerPixel],
	);
	const activeLm = useMemo(() => (activeTargetKey ? CEPHALOMETRIC_LANDMARKS.find((l) => l.key === activeTargetKey) ?? null : null), [activeTargetKey]);
	const isAllPlaced = analysis.placedCount === CEPHALOMETRIC_LANDMARKS.length;
	const placedPercent = Math.round((analysis.placedCount / analysis.totalCount) * 100);

	const contourDoubtKeys = useMemo<readonly LandmarkKey[]>(() => {
		if (!contourAssessments) return [];
		const out: LandmarkKey[] = [];
		for (const def of CEPHALOMETRIC_LANDMARKS) {
			if (contourAssessments[def.key]?.doubt) {
				out.push(def.key);
			}
		}
		return out;
	}, [contourAssessments]);

	const handleRunContourDraftPlacement = useCallback(async () => {
		if (!imageUrl) {
			showToast(
				"Загрузите снимок ТРГ, чтобы выполнить черновую расстановку по контуру.",
				"warning",
			);
			return;
		}
		setIsContourAligning(true);
		try {
			const validScale = resolveValidTrgScaleMmPerPixel(scaleMmPerPixel);
			const result = await runContourDraftAutoAlignFromImageUrl(imageUrl, {
				existingLandmarks: landmarks,
				lockedKeys: manualLandmarkKeysRef.current,
				overwriteExisting: false,
				facing: resolveCephFacing(initialImageSide),
				...(validScale !== undefined ? { scaleMmPerPixel: validScale } : {}),
			});
			if (!result.ok) {
				showToast(result.messageRu, "warning");
				return;
			}
			setLastRunBackend({ backend: "contour_draft" });
			setLandmarks((prev) => {
				const merged: LandmarkMap = { ...result.landmarks };
				for (const lockedKey of manualLandmarkKeysRef.current) {
					const existing = prev[lockedKey];
					if (existing) {
						merged[lockedKey] = existing;
					}
				}
				return merged;
			});
			setContourAssessments(result.assessments);
			setContourDraftNoticeRu(result.noticeRu);
			setActiveTargetKey(null);
			void SoundFeedbackService.getInstance().playActionSuccess();
			if (result.draftPlacedCount === 0) {
				const allManual =
					result.preservedManualCount > 0 &&
					result.preservedManualCount >= Object.keys(landmarks).length;
				showToast(
					allManual
						? "Все ориентиры уже отмечены вручную — существующие точки не изменены."
						: "На снимке уже расставлены все ориентиры. Нажмите «Очистить разметку», чтобы построить черновик заново.",
					"info",
				);
			} else if (result.doubtfulKeys.length > 0) {
				showToast(
					`${DRAFT_PLACEMENT_NOTICE_RU} (сомнительных: ${result.doubtfulKeys.length}).`,
					"info",
				);
			} else {
				showToast(DRAFT_PLACEMENT_NOTICE_RU, "success");
			}
		} catch (err: unknown) {
			clientLogger.warn("[CephModal] Contour draft placement failed", err, {
				module: "CephModal",
			});
			showToast(
				"Не удалось выполнить черновую расстановку по контуру. Текущие точки не изменены — попробуйте снова.",
				"error",
			);
		} finally {
			setIsContourAligning(false);
		}
	}, [imageUrl, landmarks, scaleMmPerPixel, initialImageSide]);

	const handleLandmarkChange = useCallback((key: LandmarkKey, point: Point2D) => {
		manualLandmarkKeysRef.current.add(key);
		setLandmarks((prev) => ({ ...prev, [key]: point }));
		setContourAssessments((prev) => {
			const current = prev?.[key];
			if (!prev || !current) return prev;
			return {
				...prev,
				[key]: {
					...current,
					point,
					source: "manual",
					doubt: false,
					doubtCodes: [],
					doubtReasonsRu: [],
				},
			};
		});
		void SoundFeedbackService.getInstance().playActionSuccess();
		const currentIndex = CEPHALOMETRIC_LANDMARKS.findIndex((l) => l.key === key);
		if (currentIndex !== -1) {
			const count = CEPHALOMETRIC_LANDMARKS.length;
			const nextUnplaced = Array.from({ length: count }, (_, offset) => {
				const idx = (currentIndex + 1 + offset) % count;
				return CEPHALOMETRIC_LANDMARKS[idx];
			}).find((l): l is (typeof CEPHALOMETRIC_LANDMARKS)[number] => Boolean(l && l.key !== key && !landmarks[l.key]));
			setActiveTargetKey(nextUnplaced ? nextUnplaced.key : null);
		}
	}, [landmarks]);

	const handleRemoveLandmark = useCallback((key: LandmarkKey) => {
		manualLandmarkKeysRef.current.delete(key);
		setLandmarks((prev) => {
			const next = { ...prev };
			delete next[key];
			return next;
		});
		setContourAssessments((prev) => {
			if (!prev || !prev[key]) return prev;
			const next = { ...prev };
			delete next[key];
			return next;
		});
	}, []);

	useEffect(() => {
		if (!isOpen) return;
		const handleIntent = (intentText: string) => {
			const intent = parseDentalVoiceSpeech(intentText);
			if (intent.cephLandmarks && intent.cephLandmarks.length > 0) {
				const firstL = intent.cephLandmarks[0];
				if (firstL) {
					const matchedDef = CEPHALOMETRIC_LANDMARKS.find((l) => l.key.toLowerCase() === firstL.landmarkKey.toLowerCase());
					if (matchedDef) {
						if (firstL.action === "clear") {
							handleRemoveLandmark(matchedDef.key);
							showToast(`Голос: Сброшена ${matchedDef.nameRu}`, "info");
						} else {
							setActiveTargetKey(matchedDef.key);
							void SoundFeedbackService.getInstance().playActionSuccess();
							showToast(`Голос: Выбран ориентир ${matchedDef.nameRu}`, "success");
						}
					}
				}
			}
		};

		const client = UnifiedAudioClient.getInstance();
		const unsub = client.subscribe({
			onStateChange: (state) => {
				const isL = state === "listening" || state === "connecting";
				setIsVoiceListening(isL);
				if (!isL) setVoiceInterimText("");
			},
			onInterimText: (interim) => {
				setVoiceInterimText(interim || "");
				if (interim && interim.trim()) {
					handleIntent(interim.trim());
				}
			},
			onFinalText: (_final, accumulated) => {
				const full = (accumulated || _final || "").trim();
				setVoiceInterimText(full);
				if (full) {
					handleIntent(full);
				}
			},
		});
		return () => unsub();
	}, [isOpen, handleRemoveLandmark]);

	const handleApplyPreset = useCallback((preset: LandmarkMap, label: string) => {
		const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId || "");
		if (!imageUrl) {
			if (isDemo) {
				setImageUrl(SAMPLE_TRG_CEPHALOGRAM_URL);
			} else {
				showToast("Снимок ТРГ не загружен. Пресет применен к координатам, прикрепите снимок пациента.", "info");
			}
		}
		manualLandmarkKeysRef.current.clear();
		setContourAssessments(null);
		setContourDraftNoticeRu(null);
		setLastRunBackend(null);
		setLandmarks(preset);
		setActiveTargetKey(null);
		showToast(`Применен пресет: ${label}`, "success");
		void SoundFeedbackService.getInstance().playActionSuccess();
	}, [imageUrl, patientId]);

	const handleResetLandmarks = useCallback(() => {
		manualLandmarkKeysRef.current.clear();
		setContourAssessments(null);
		setContourDraftNoticeRu(null);
		setLastRunBackend(null);
		setLandmarks({});
		setActiveTargetKey(null);
		showToast("Разметка ориентиров сброшена", "info");
	}, []);

	const handleLoadPreset = () => {
		const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId || "");
		if (isDemo) {
			setImageUrl(SAMPLE_TRG_CEPHALOGRAM_URL);
			setLandmarks(DEFAULT_CEPH_LANDMARKS_PRESET);
			setActiveTargetKey(null);
			showToast("Загружена эталонная анатомическая разметка ТРГ со снимком", "success");
		} else {
			showToast("Загрузка тестового образца снимка доступна только в Демо-режиме. Загрузите снимок пациента.", "warning");
		}
	};

	const currentEffectiveProtocolText = useMemo(() => {
		if (analysis.placedCount >= 10) return analysis.diagnosis.protocol043Text;
		return generateConsultationNoteWithoutCeph(patientName, isImageLoaded, analysis.placedCount, analysis.totalCount);
	}, [analysis.placedCount, analysis.diagnosis.protocol043Text, patientName, isImageLoaded, analysis.totalCount]);

	const handleSaveToEmrOnly = useCallback(() => {
		try {
			const record = saveCephalometricAnalysisToEmr({
				patientId,
				patientName,
				imageUrl,
				landmarks,
				...(scaleMmPerPixel !== undefined ? { scaleMmPerPixel } : {}),
				analysis,
				source: aiStats ? "ai" : "manual",
				backendUsed: aiStats?.isCalibratedFallback ? "Калиброванный шаблон" : aiBackendLabel,
				isCalibratedFallback: aiStats?.isCalibratedFallback,
			});
			void SoundFeedbackService.getInstance().playActionSuccess();
			showToast("Анализ ТРГ сохранён в медкарту пациента", "success");
			void record;
		} catch (err) {
			showToast(`Ошибка сохранения в ЭМК: ${err instanceof Error ? err.message : String(err)}`, "error");
		}
	}, [patientId, patientName, imageUrl, landmarks, scaleMmPerPixel, analysis, aiStats, aiBackendLabel]);

	const handleInsertToChart = () => {
		if (onInsertToProtocol) onInsertToProtocol(currentEffectiveProtocolText);

		if (onApplyAnalysis) {
			const trgValues: Record<string, number> = {};
			for (const m of analysis.measurements) {
				if (m.value !== null) {
					const key = m.id.toLowerCase().replace(/-/g, "_");
					trgValues[key] = m.value;
					if (m.symbol) {
						trgValues[m.symbol.toLowerCase().replace(/-/g, "_")] = m.value;
					}
				}
			}
			onApplyAnalysis({
				trgValues,
				skeletalClass: analysis.diagnosis.skeletalClassRu || analysis.diagnosis.skeletalClass,
			});
		}

		// Честное сохранение структурированных данных цефалометрии в ЭМК и базу данных
		let emrSaveFailed = false;
		try {
			saveCephalometricAnalysisToEmr({
				patientId,
				patientName,
				imageUrl,
				landmarks,
				...(scaleMmPerPixel !== undefined ? { scaleMmPerPixel } : {}),
				analysis,
				source: aiStats ? "ai" : "manual",
				backendUsed: aiStats?.isCalibratedFallback ? "Калиброванный шаблон" : aiBackendLabel,
				isCalibratedFallback: aiStats?.isCalibratedFallback,
			});
		} catch (err) {
			emrSaveFailed = true;
			clientLogger.warn("[CephModal] Error saving cephalometrics to EMR", err, { module: "CephModal" });
		}

		try {
			const setVisitNoteForm = useVisitStore.getState().setVisitNoteForm;
			if (setVisitNoteForm) {
				setVisitNoteForm((prev) => ({
					...prev,
					complaint: prev.complaint ? `${prev.complaint}\n\n[Ортодонтия] Ортодонтический прием (ТРГ)` : "Ортодонтический приём. Жалобы на скученность зубов и прикус.",
					objectiveStatus: prev.objectiveStatus ? `${prev.objectiveStatus}\n\n${currentEffectiveProtocolText}` : currentEffectiveProtocolText,
					treatmentPlan: prev.treatmentPlan ? `${prev.treatmentPlan}\n\n[Ортодонтия] Диагностический протокол ТРГ сохранен: ${analysis.diagnosis.skeletalClassRu}.` : `Ортодонтическое лечение: протокол ТРГ сохранен (${analysis.diagnosis.skeletalClassRu}), согласование аппаратуры.`,
				}));
			}
		} catch (storeErr) {
			clientLogger.warn("[CephModal] Error updating visit store with ceph protocol", storeErr, {
				module: "CephModal",
			});
		}

		if (typeof window !== "undefined") {
			try {
				emitClinicEvent("soap:apply-protocol", { protocolText: currentEffectiveProtocolText, title: "Протокол ТРГ (Медицинская карта)", soap: { treatmentDescription: currentEffectiveProtocolText }, mode: "smart_append" });
			} catch (eventErr) {
				clientLogger.warn("[CephModal] Error dispatching SOAP protocol event", eventErr, {
					module: "CephModal",
				});
			}
		}
		if (emrSaveFailed) {
			showToast("Протокол ТРГ вставлен в карту визита, но не удалось сохранить исследование в ЭМК", "warning");
		} else {
			showToast("Протокол ТРГ вставлен в медицинскую карту", "success");
		}
		onClose();
	};

	const handleSaveConsultationWithoutCeph = useCallback(() => {
		executeSaveConsultationWithoutCeph({
			patientId,
			patientName,
			imageUrl,
			landmarks,
			scaleMmPerPixel,
			analysis,
			isImageLoaded,
			onInsertToProtocol,
			onClose,
		});
	}, [patientName, isImageLoaded, analysis, landmarks, scaleMmPerPixel, imageUrl, patientId, onInsertToProtocol, onClose]);

	const handleOpenPopoutStudio = useCallback(() => {
		executeOpenPopoutStudio({
			patientId,
			patientName,
			imageUrl,
			landmarks,
			scaleMmPerPixel,
			analysis,
			onClose,
		});
	}, [patientId, patientName, imageUrl, landmarks, scaleMmPerPixel, analysis, onClose]);

	useEffect(() => {
		if (!isOpen) return;
		const unsub = subscribeCephSyncChannel((msg) => {
			if (msg.type === "CEPH_LANDMARKS_UPDATED" && msg.payload && typeof msg.payload === "object") {
				const rawLandmarks = "landmarks" in msg.payload ? msg.payload.landmarks : undefined;
				if (rawLandmarks && typeof rawLandmarks === "object" && !Array.isArray(rawLandmarks)) {
					const validLandmarks: LandmarkMap = {};
					for (const def of CEPHALOMETRIC_LANDMARKS) {
						const pt: unknown = Reflect.get(rawLandmarks, def.key);
						if (
							pt &&
							typeof pt === "object" &&
							"x" in pt &&
							typeof pt.x === "number" &&
							"y" in pt &&
							typeof pt.y === "number"
						) {
							validLandmarks[def.key] = { x: pt.x, y: pt.y };
						}
					}
					if (Object.keys(validLandmarks).length > 0) {
						setLandmarks(validLandmarks);
					}
				}
				const rawScale = "scaleMmPerPixel" in msg.payload ? msg.payload.scaleMmPerPixel : undefined;
				const validSyncScale = typeof rawScale === "number" ? resolveValidTrgScaleMmPerPixel(rawScale) : undefined;
				if (validSyncScale !== undefined) {
					setScaleMmPerPixel(validSyncScale);
				}
			} else if (msg.type === "CEPH_INSERT_TO_PROTOCOL" && msg.payload && typeof msg.payload === "object") {
				const protocolText = "protocolText" in msg.payload ? msg.payload.protocolText : undefined;
				if (typeof protocolText === "string" && protocolText.length > 0 && onInsertToProtocol) {
					onInsertToProtocol(protocolText);
				}
			}
		});
		return () => unsub();
	}, [isOpen, onInsertToProtocol]);

	const handleCopyText = async () => {
		const copied = await copyToClinicClipboard(currentEffectiveProtocolText);
		if (!copied) {
			setCopied(false);
			showToast("Не удалось скопировать текст", "error");
			return;
		}
		setCopied(true);
		showToast("Протокол скопирован в буфер обмена", "success");
		if (copyTimerRef.current) {
			clearTimeout(copyTimerRef.current);
			copyTimerRef.current = null;
		}
	};

	const toggleVoiceListening = useCallback(async () => {
		const client = UnifiedAudioClient.getInstance();
		if (isVoiceListening) {
			await client.stop();
		} else {
			try {
				await client.start();
			} catch {
				showToast("Не удалось запустить микрофон", "warning");
			}
		}
	}, [isVoiceListening]);

	return {
		activeTab,
		setActiveTab,
		mobileView,
		setMobileView,
		imageUrl,
		setImageUrl,
		landmarks,
		setLandmarks,
		activeTargetKey,
		setActiveTargetKey,
		isImageLoaded,
		filterMode,
		setFilterMode,
		brightness,
		setBrightness,
		contrast,
		setContrast,
		showPolygon,
		setShowPolygon,
		showPlanes,
		setShowPlanes,
		showLabels,
		setShowLabels,
		scaleMmPerPixel,
		setScaleMmPerPixel,
		isVoiceListening,
		voiceInterimText,
		copied,
		aiBackendPref,
		setAiBackendPref,
		isAiInferring,
		aiStats,
		detectedBackend,
		aiBackendBadge,
		aiBackendLabel,
		analysis,
		activeLm,
		isAllPlaced,
		placedPercent,
		handleRunAiAutoPlacement,
		isContourAligning,
		contourAssessments,
		contourDoubtKeys,
		contourDraftNoticeRu,
		handleRunContourDraftPlacement,
		handleLandmarkChange,
		handleRemoveLandmark,
		handleApplyPreset,
		handleResetLandmarks,
		handleLoadPreset,
		currentEffectiveProtocolText,
		handleSaveToEmrOnly,
		handleInsertToChart,
		handleSaveConsultationWithoutCeph,
		handleOpenPopoutStudio,
		handleCopyText,
		toggleVoiceListening,
	};
}
