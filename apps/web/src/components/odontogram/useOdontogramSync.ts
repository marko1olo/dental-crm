/**
 * apps/web/src/components/odontogram/useOdontogramSync.ts
 * DENTE Dental CRM — Reactive Odontogram Sync Hook & Facade (<= 250 lines).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useWebsocket } from "../../hooks/useWebsocket";
import { isDemoPatientId, isDemoShowcaseMode } from "../../lib/demoMode";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { actionFailureToast } from "../../lib/panelStateText";
import { resolveClinicWsUrl } from "../../lib/wsUrlResolver";
import { showToast } from "../GlobalToast";
import { logger } from "../../utils/logger";
import {
	PEDIATRIC_TOP_TEETH,
	PEDIATRIC_BOTTOM_TEETH,
	createDefaultAdultTeethData,
	type ToothData,
	type ToothState,
} from "./ToothChart";
import { getInitialShowcaseTeeth } from "./odontogramModuleConstants";
import {
	applyUpdatedStatesToTeeth,
	loadTeethFromLocalCache,
	mergeTeethWithLocalCache,
	persistTeethLocally,
	type ApplyUpdatedStatesOptions,
} from "./syncModules/odontogramIndexedDbSync";
import {
	fetchToothStatesFromServer,
	flushPendingOdontogramMutations,
	sendToothStatesBatch,
} from "./syncModules/odontogramApiBatchSync";
import { attachOdontogramEventListeners } from "./syncModules/odontogramEventListeners";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface UseOdontogramSyncProps {
	patientId: string;
	pediatricMode?: boolean | undefined;
	initialSelectedTooth?: number | undefined;
	setAiPendingProposal?: React.Dispatch<
		React.SetStateAction<{
			source: "voice" | "vision" | "sensor";
			title: string;
			findings: Array<{ toothNumber: number; state: ToothState; surfaces?: string[] }>;
		} | null>
	> | undefined;
	onClearMenu?: () => void;
}

function buildBaselineTeeth(patientId: string, pediatricMode?: boolean): ToothData[] {
	if (isDemoShowcaseMode() || isDemoPatientId(patientId)) {
		return getInitialShowcaseTeeth(pediatricMode);
	}
	const healthyState: ToothState = "Healthy";
	return pediatricMode
		? [...PEDIATRIC_TOP_TEETH, ...PEDIATRIC_BOTTOM_TEETH].map((num) => ({
				toothNumber: num,
				state: healthyState,
			}))
		: createDefaultAdultTeethData();
}

export function useOdontogramSync({
	patientId,
	pediatricMode,
	initialSelectedTooth,
	setAiPendingProposal,
	onClearMenu,
}: UseOdontogramSyncProps) {
	const currentPatientIdRef = useRef<string>(patientId);
	const onClearMenuRef = useRef(onClearMenu);
	onClearMenuRef.current = onClearMenu;

	const [teethData, setTeethData] = useState<ToothData[]>(() => {
		if (patientId) {
			const cached = loadTeethFromLocalCache(patientId);
			if (cached && cached.length > 0) return cached;
		}
		return buildBaselineTeeth(patientId, pediatricMode);
	});

	const [teethLoad, setTeethLoad] = useState<
		| { phase: "loading" }
		| { phase: "ready" }
		| { phase: "failed"; status: number | null }
	>({ phase: "loading" });

	const [teethReloadToken, setTeethReloadToken] = useState(0);
	const teethDataRef = useRef<ToothData[]>([]);
	teethDataRef.current = teethData;

	const [selectedTeeth, setSelectedTeeth] = useState<number[]>(() =>
		typeof initialSelectedTooth === "number" && Number.isFinite(initialSelectedTooth)
			? [initialSelectedTooth]
			: [],
	);
	useEffect(() => {
		if (typeof initialSelectedTooth === "number" && Number.isFinite(initialSelectedTooth)) {
			setSelectedTeeth((prev) =>
				prev.length === 1 && prev[0] === initialSelectedTooth ? prev : [initialSelectedTooth],
			);
		}
	}, [initialSelectedTooth]);
	const [activeSurfaces, setActiveSurfaces] = useState<string[]>([]);
	const activeSurfacesRef = useRef(activeSurfaces);
	activeSurfacesRef.current = activeSurfaces;

	const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
	const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
		new Date().toLocaleTimeString("ru-RU"),
	);
	const soapDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pendingSoapFindingsRef = useRef<Array<{ toothNumber: number; state: ToothState; surfaces?: string[] | undefined }>>([]);

	const { lastMessage } = useWebsocket(
		resolveClinicWsUrl("/api/ws/schedule"),
	);

	useEffect(() => {
		if (lastMessage?.type !== "UPDATE_ODONTOGRAM") return;
		const payload = isPlainRecord(lastMessage.payload) ? lastMessage.payload : null;
		if (!payload || payload.patientId !== patientId) return;
		const rawStates = Array.isArray(payload.states) ? payload.states : [];
		const incoming = rawStates.filter(
			(item): item is ToothData =>
				isPlainRecord(item) && typeof item.toothNumber === "number" && typeof item.state === "string",
		);
		if (!incoming.length) return;

		setTeethData((prev) => {
			const merged = [...prev];
			for (const tooth of incoming) {
				const idx = merged.findIndex((x) => x.toothNumber === tooth.toothNumber);
				if (idx > -1) merged[idx] = tooth;
				else merged.push(tooth);
			}
			return merged;
		});
	}, [lastMessage, patientId]);

	const updateToothState = useCallback(
		async (
			toothNumbers: number[],
			state: ToothState,
			surfacesOverride?: readonly string[] | undefined,
			options?: (ApplyUpdatedStatesOptions & { readonly keepMenuOpen?: boolean | undefined }) | undefined,
		) => {
			const currentActiveSurfaces = activeSurfacesRef.current;
			const apiSurfaces: string[] | undefined =
				surfacesOverride !== undefined
					? surfacesOverride.length > 0 ? [...surfacesOverride] : undefined
					: currentActiveSurfaces.length > 0 ? [...currentActiveSurfaces] : undefined;

			const next = applyUpdatedStatesToTeeth(
				teethDataRef.current,
				toothNumbers,
				state,
				surfacesOverride,
				currentActiveSurfaces,
				options,
			);

			setTeethData(next);
			persistTeethLocally(patientId, next);
			setLastSavedAt(new Date().toLocaleTimeString("ru-RU"));

			emitClinicEvent("odontogram:update", { patientId, states: next });

			if (typeof window !== "undefined") {
				const singleToothNumber = toothNumbers.length === 1 ? toothNumbers[0] : undefined;
				if (singleToothNumber !== undefined && state !== "Healthy") {
					pendingSoapFindingsRef.current.push({
						toothNumber: singleToothNumber,
						state,
						...(apiSurfaces ? { surfaces: apiSurfaces } : {}),
					});
					if (soapDebounceTimerRef.current) {
						clearTimeout(soapDebounceTimerRef.current);
					}
					soapDebounceTimerRef.current = setTimeout(() => {
						const batch = [...pendingSoapFindingsRef.current];
						pendingSoapFindingsRef.current = [];
						if (typeof window === "undefined" || batch.length === 0) return;
						for (const finding of batch) {
							emitClinicEvent("soap:apply-protocol", {
										patientId,
										finding,
										mode: "smart_append",
										immediate: true,
									});
						}
					}, 250);
				} else if (toothNumbers.length >= 20 && state === "Healthy") {
					if (soapDebounceTimerRef.current) {
						clearTimeout(soapDebounceTimerRef.current);
						soapDebounceTimerRef.current = null;
					}
					pendingSoapFindingsRef.current = [];
					emitClinicEvent("soap:apply-protocol", {
								patientId,
								soap: {
									objective:
										"Полость рта санирована. Слизистая оболочка бледно-розовая, умеренно увлажнена. Зубные ряды интактные, прикус физиологический. Патологических изменений пародонта и твердых тканей зубов не выявлено.",
									assessment: "Z01.2 Стоматологическое обследование (Здоров)",
									plan: "1. Профессиональная гигиена полости рта 1 раз в 6 месяцев.\n2. Контрольный профилактический осмотр через 6 месяцев.",
									diagnosisIcd10: "Z01.2",
								},
								mode: "smart_append",
								immediate: true,
							});
				}
			}

			if (!options?.keepMenuOpen) {
				onClearMenuRef.current?.();
				setSelectedTeeth((prev) => (prev.length > 0 ? [] : prev));
			}

			if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
				try {
					navigator.vibrate([15, 30, 15]);
				} catch (vibrateErr: unknown) {
					logger.debug("[useOdontogramSync] Vibration skipped:", vibrateErr);
				}
			}

			const updatedTarget =
				toothNumbers.length === 1
					? next.find((t) => t.toothNumber === toothNumbers[0])
					: undefined;
			const hasExtendedMeta = Boolean(
				options?.layerMode ||
				options?.concurrentLayersOverride ||
				options?.supernumeraryAnchor ||
				options?.dualPairActive !== undefined ||
				options?.customColorHex,
			);

			await sendToothStatesBatch(
				patientId,
				toothNumbers,
				state,
				hasExtendedMeta
					? {
							surfaces: apiSurfaces,
							...(options?.layerMode ? { layerMode: options.layerMode } : {}),
							...(updatedTarget?.concurrentLayers
								? { concurrentLayers: updatedTarget.concurrentLayers }
								: options?.concurrentLayersOverride
									? { concurrentLayers: options.concurrentLayersOverride }
									: {}),
							...(options?.supernumeraryAnchor
								? { supernumeraryAnchor: options.supernumeraryAnchor }
								: {}),
							...(options?.dualPairActive !== undefined
								? { dualPairActive: options.dualPairActive }
								: {}),
							...(options?.customColorHex
								? { customColorHex: options.customColorHex }
								: {}),
						}
					: apiSurfaces,
			);
			if (!options?.keepMenuOpen) {
				setActiveSurfaces((prev) => (prev.length > 0 ? [] : prev));
			}
		},
		[patientId],
	);

	const updateToothStateRef = useRef(updateToothState);
	updateToothStateRef.current = updateToothState;

	useEffect(() => {
		const isSamePatient = currentPatientIdRef.current === patientId;
		currentPatientIdRef.current = patientId;
		const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
		const defaultBaseline = buildBaselineTeeth(patientId, pediatricMode);

		const cachedTeeth = loadTeethFromLocalCache(patientId);
		if (cachedTeeth && cachedTeeth.length > 0) {
			setTeethData(cachedTeeth);
		} else if (!isSamePatient || teethDataRef.current.length === 0 || !teethDataRef.current.some((t) => t.state !== "Healthy")) {
			setTeethData(defaultBaseline);
			teethDataRef.current = defaultBaseline;
		}
		setTeethLoad({ phase: "loading" });
		setSelectedTeeth((prev) => {
			if (typeof initialSelectedTooth === "number" && Number.isFinite(initialSelectedTooth)) {
				return !isSamePatient || prev.length === 0 ? [initialSelectedTooth] : prev;
			}
			return prev.length > 0 ? [] : prev;
		});
		setActiveSurfaces((prev) => (prev.length > 0 ? [] : prev));
		onClearMenuRef.current?.();

		const controller = new AbortController();
		let cancelled = false;
		const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId || "");

		const applyFallback = (errStatus: number | null, shouldToast = false) => {
			const localCached = loadTeethFromLocalCache(patientId);
			if (localCached && localCached.length > 0) {
				setTeethData(localCached);
				setTeethLoad({ phase: "ready" });
			} else if (isSamePatient && teethDataRef.current.length > 0 && teethDataRef.current.some((t) => t.state !== "Healthy")) {
				persistTeethLocally(patientId, teethDataRef.current);
				setTeethLoad({ phase: "ready" });
			} else if (isDemo || !isUuid || errStatus === 404) {
				setTeethData(defaultBaseline);
				setTeethLoad({ phase: "ready" });
			} else {
				if (shouldToast) {
					showToast(
						actionFailureToast("Зубная формула не загружена — показан базовый шаблон", errStatus),
						"error",
					);
				}
				setTeethData(defaultBaseline);
				setTeethLoad({ phase: "failed", status: errStatus });
			}
		};

		const loadTeeth = async () => {
			if (!patientId) {
				setTeethData(defaultBaseline);
				setTeethLoad({ phase: "ready" });
				return;
			}
			try {
				await new Promise<void>((resolve) => {
					setTimeout(resolve, 0);
				});
				if (cancelled) return;
				// Flush any pending offline mutations first so server DB has latest data
				if (typeof navigator !== "undefined" && navigator.onLine) {
					try {
						await flushPendingOdontogramMutations(patientId);
					} catch (flushErr: unknown) {
						// proceed with fetch even if flush encountered individual item error
						logger.warn("[useOdontogramSync] Outbox flush failed before fetch:", flushErr);
					}
				}
				if (cancelled) return;

				const { states, status, rawBody } = await fetchToothStatesFromServer(patientId, controller.signal);
				if (cancelled) return;
				if (states === null) {
					if (status !== 404 && isUuid) logger.error(`[tooth states] ${status} ${rawBody.slice(0, 300)}`);
					applyFallback(status, true);
					return;
				}
				const localCached = loadTeethFromLocalCache(patientId);
				const baseTeeth = localCached && localCached.length > 0 ? localCached : (isSamePatient && teethDataRef.current.length > 0 ? teethDataRef.current : defaultBaseline);
				const finalTeeth = mergeTeethWithLocalCache(baseTeeth, states);
				setTeethData(finalTeeth);
				persistTeethLocally(patientId, finalTeeth);
				setTeethLoad({ phase: "ready" });
			} catch (err: unknown) {
				if (
					cancelled ||
					controller.signal.aborted ||
					(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
				) {
					return;
				}
				logger.error("[tooth states] запрос не выполнен", err);
				const rawStatus = typeof err === "object" && err !== null ? Reflect.get(err, "status") : null;
				applyFallback(typeof rawStatus === "number" ? rawStatus : null, true);
			}
		};
		void loadTeeth();

		const handleOnline = () => {
			void flushPendingOdontogramMutations(patientId).then((res) => {
				if (res.syncedCount > 0) {
					setTeethReloadToken((t) => t + 1);
				}
			});
		};
		if (typeof window !== "undefined") {
			window.addEventListener("online", handleOnline);
		}

		const detachListeners = attachOdontogramEventListeners({
			patientId,
			onUpdateToothState: (teeth, state) => updateToothStateRef.current(teeth, state),
			onSetTeethData: setTeethData,
			onSetAiPendingProposal: setAiPendingProposal,
			onSetIsMultiSelectMode: setIsMultiSelectMode,
		});

		return () => {
			cancelled = true;
			controller.abort();
			detachListeners();
			if (soapDebounceTimerRef.current) {
				clearTimeout(soapDebounceTimerRef.current);
				soapDebounceTimerRef.current = null;
			}
			if (typeof window !== "undefined") {
				window.removeEventListener("online", handleOnline);
			}
		};
	}, [patientId, teethReloadToken, pediatricMode, setAiPendingProposal]);

	return {
		teethData, setTeethData, teethLoad, setTeethLoad, teethReloadToken, setTeethReloadToken,
		teethDataRef, selectedTeeth, setSelectedTeeth, activeSurfaces, setActiveSurfaces,
		activeSurfacesRef, isMultiSelectMode, setIsMultiSelectMode, lastSavedAt, setLastSavedAt,
		updateToothState, updateToothStateRef,
	};
}
