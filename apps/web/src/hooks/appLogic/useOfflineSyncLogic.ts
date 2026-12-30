import { useCallback, useEffect, useMemo, useRef } from "react";
import type {
	LocalBridgeReadinessResponse,
	LocalBridgeUsePlansResponse,
} from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import { getErrorStatus, isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { readDenteClinicToken, readDenteStaffToken } from "../../lib/safeLocalStorage";

function isPersistenceIntegrityPayload(
	value: unknown,
): value is PersistenceIntegrityReport & { meta?: PersistenceHealth } {
	return isPlainRecord(value);
}

function isLocalBridgeUsePlansPayload(
	value: unknown,
): value is LocalBridgeUsePlansResponse {
	return isPlainRecord(value) && "readiness" in value;
}
import { useRealtimeSyncAndToastStore } from "../../store/useRealtimeSyncAndToastStore";
import { showToast } from "../../components/GlobalToast";
import { actionFailureToast } from "../../lib/panelStateText";
import {
	browserCapabilityFailureMessage,
	normalizePersistenceHealth,
	operatorWorkflowFailureMessage,
	responseErrorMessage,
	type PersistenceHealth,
	type PersistenceIntegrityReport,
} from "../../AppHelpers";
import { inspectBrowserContinuity } from "../../browserContinuity";
import {
	ensureCrossTabSyncInitialized,
	onCrossTabVisitStatusChange,
	onCrossTabPatientBalanceChange,
	onCrossTabClinicalEntityChange,
	removeCachedEntity,
} from "../../services/storage";
import type { ClinicalEntityChangedPayload } from "../../services/storage/storageTypes";
import { invalidateApiCache } from "../../lib/apiCacheEngine";
import { logger } from "../../utils/logger";
import { syncEngine } from "../../services/sync/syncEngine";
import type { OfflineSyncLogicSlice } from "./types";
import { useShallow } from "zustand/react/shallow";
import { emitClinicEvent, onClinicEvent } from "../../lib/clinicEventBus";

const ENTITY_CACHE_INVALIDATION_PATTERNS: Readonly<Record<string, readonly RegExp[]>> = {
	visit: [/^\/api\/(?:visits|appointments|schedule)/i],
	visit_draft: [/^\/api\/(?:visits|appointments|schedule)/i],
	appointment: [/^\/api\/(?:appointments|schedule|visits)/i],
	patient: [/^\/api\/patients/i],
	odontogram: [/^\/api\/(?:odontogram|visits|patients)/i],
	payment: [/^\/api\/(?:billing|payments|invoices|finance)/i],
	billing: [/^\/api\/(?:billing|payments|invoices|finance)/i],
	invoice: [/^\/api\/(?:billing|payments|invoices|finance)/i],
	pricelist: [/^\/api\/(?:settings\/price|catalog|price-lists)/i],
	price: [/^\/api\/(?:settings\/price|catalog|price-lists)/i],
	catalog: [/^\/api\/(?:settings\/price|catalog|price-lists)/i],
	templates: [/^\/api\/(?:templates|document-templates|emr\/templates|somatic)/i],
	template: [/^\/api\/(?:templates|document-templates|emr\/templates|somatic)/i],
	somatic: [/^\/api\/(?:templates|document-templates|emr\/templates|somatic)/i],
	inventory: [/^\/api\/inventory/i],
	lab: [/^\/api\/lab/i],
	insurance: [/^\/api\/insurance/i],
	staff: [/^\/api\/(?:settings\/staff|hr\/doctors)/i],
	doctor: [/^\/api\/(?:settings\/staff|hr\/doctors)/i],
	clinic: [/^\/api\/(?:settings\/clinic|settings\/branches|workspace\/profile)/i],
	branch: [/^\/api\/(?:settings\/clinic|settings\/branches|workspace\/profile)/i],
	pharmacology: [/^\/api\/(?:pharmacology|prescriptions)/i],
	prescription: [/^\/api\/(?:pharmacology|prescriptions)/i],
	clinical_rule: [/^\/api\/clinical\/rules/i],
	clinical_rules: [/^\/api\/clinical\/rules/i],
};

function invalidateCacheForClinicalEntity(event: ClinicalEntityChangedPayload): void {
	const rawKind = (event.entityKind ?? event.entityType ?? "").trim().toLowerCase();
	const entityId = typeof event.entityId === "string" ? event.entityId.trim() : "";
	const patientId = typeof event.patientId === "string" ? event.patientId.trim() : "";

	if (entityId.length > 0) {
		invalidateApiCache(entityId);
	}
	if (patientId.length > 0) {
		invalidateApiCache(patientId);
	}

	if (rawKind.length > 0) {
		const patterns = ENTITY_CACHE_INVALIDATION_PATTERNS[rawKind];
		if (patterns) {
			for (const pattern of patterns) {
				invalidateApiCache(pattern);
			}
		} else {
			invalidateApiCache(rawKind);
		}
		if (entityId.length > 0) {
			void removeCachedEntity(rawKind, entityId).catch((cacheErr: unknown) => {
				logger.debug("[OfflineSync] Failed to remove stale cached clinical entity:", cacheErr);
			});
		}
	}
}

const OFFLINE_LOGIC_FETCH_TIMEOUT_MS = 30_000;

async function fetchWithTimeout(input: string, init: RequestInit): Promise<Response> {
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timer = controller ? setTimeout(() => controller.abort(), OFFLINE_LOGIC_FETCH_TIMEOUT_MS) : null;
	if (timer && typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
	try {
		return await fetch(input, {
			...init,
			...(controller ? { signal: controller.signal } : {}),
		});
	} finally {
		if (timer) clearTimeout(timer);
	}
}

interface OfflineSyncAuthContext {
	readonly denteClinicalReadHeaders?: (
		customHeaders?: Record<string, string>,
	) => Record<string, string>;
}

interface UseOfflineSyncLogicProps {
	auth?: OfflineSyncAuthContext | null | undefined;
	setError: (err: string | null) => void;
}

export function useOfflineSyncLogic({
	auth,
	setError,
}: UseOfflineSyncLogicProps): OfflineSyncLogicSlice {
		const authRef = useRef(auth);
		authRef.current = auth;
		const staffToken = readDenteStaffToken();
		const clinicToken = readDenteClinicToken();
		const {
			isOnline,
			setIsOnline: setRealtimeIsOnline,
		} = useRealtimeSyncAndToastStore(
			useShallow((s) => ({
				isOnline: s.isOnline,
				setIsOnline: s.setIsOnline,
			})),
		);

		const {
			localAutosaveReady,
			browserContinuity,
			isPersistenceExporting,
		} = useAppStore(
			useShallow((s) => ({
				localAutosaveReady: s.localAutosaveReady,
				browserContinuity: s.browserContinuity,
				isPersistenceExporting: s.isPersistenceExporting,
			})),
		);

		const {
			setLocalAutosaveReady,
			setLastLocalSavedAt,
			setIsOnline: setLegacyIsOnline,
			setBrowserContinuity: setLegacyBrowserContinuity,
			setLocalBridgeReadiness,
			setLocalBridgeUsePlans,
			setPersistenceHealth,
			setPersistenceIntegrity,
			setIsPersistenceExporting,
		} = useMemo(() => {
			const s = useAppStore.getState();
			return {
				setLocalAutosaveReady: s.setLocalAutosaveReady,
				setLastLocalSavedAt: s.setLastLocalSavedAt,
				setIsOnline: s.setIsOnline,
				setBrowserContinuity: s.setBrowserContinuity,
				setLocalBridgeReadiness: s.setLocalBridgeReadiness,
				setLocalBridgeUsePlans: s.setLocalBridgeUsePlans,
				setPersistenceHealth: s.setPersistenceHealth,
				setPersistenceIntegrity: s.setPersistenceIntegrity,
				setIsPersistenceExporting: s.setIsPersistenceExporting,
			};
		}, []);

		const setIsOnline = useCallback(
			(val: boolean | ((prev: boolean) => boolean)) => {
				setRealtimeIsOnline(val);
				setLegacyIsOnline(val);
			},
			[setLegacyIsOnline, setRealtimeIsOnline],
		);

		const setBrowserContinuity = useCallback(
			(val: Parameters<typeof setLegacyBrowserContinuity>[0]) => {
				setLegacyBrowserContinuity(val);
				useRealtimeSyncAndToastStore
					.getState()
					.setBrowserContinuityCritical(Boolean(val && !val.localStorageWritable));
			},
			[setLegacyBrowserContinuity],
		);

	const loadPersistenceHealth = useCallback(
		async function loadPersistenceHealth(
			options: { silent?: boolean } = {},
		) {
			try {
				const currentAuth = authRef.current;
				const response = await fetchWithTimeout("/api/system/persistence/verify", {
					cache: "no-store",
					headers: currentAuth?.denteClinicalReadHeaders
						? currentAuth.denteClinicalReadHeaders({})
						: {},
				});
				if (!response.ok)
					throw new Error(
						await responseErrorMessage(
							response,
							"Проверка сервера не выполнена",
						),
					);
				const rawReport: unknown = unwrapApiEnvelope(await response.json());
				if (!isPersistenceIntegrityPayload(rawReport)) {
					throw new Error("Проверка сервера не выполнена: некорректный формат ответа.");
				}
				const report = rawReport;
				setPersistenceIntegrity(report);
				setPersistenceHealth(normalizePersistenceHealth(report));
			} catch (healthError) {
				if (!options.silent) {
					showToast(
						actionFailureToast(
							"Статус сохранности недоступен",
							getErrorStatus(healthError),
						),
						"error",
					);
					setError(
						operatorWorkflowFailureMessage(
							"Статус сохранности недоступен",
							healthError,
						),
					);
				}
			}
		},
		[staffToken, clinicToken, setError, setPersistenceIntegrity, setPersistenceHealth],
	);

	const loadPersistenceIntegrity = useCallback(
		async function loadPersistenceIntegrity(options: { silent?: boolean } = {}) {
			try {
				const currentAuth = authRef.current;
				const response = await fetchWithTimeout("/api/system/persistence/verify", {
					cache: "no-store",
					headers: currentAuth?.denteClinicalReadHeaders
						? currentAuth.denteClinicalReadHeaders()
						: {},
				});
				if (!response.ok)
					throw new Error(
						await responseErrorMessage(
							response,
							"Проверка резервной копии не выполнена",
						),
					);
				const rawReport: unknown = unwrapApiEnvelope(await response.json());
				if (!isPersistenceIntegrityPayload(rawReport)) {
					throw new Error("Проверка резервной копии не выполнена: некорректный формат ответа.");
				}
				const report = rawReport;
				setPersistenceIntegrity(report);
				if (report.meta) setPersistenceHealth(report.meta);
			} catch (verifyError) {
				if (!options.silent) {
					showToast(
						actionFailureToast(
							"Проверка резервной копии не выполнена",
							getErrorStatus(verifyError),
						),
						"error",
					);
					setError(
						operatorWorkflowFailureMessage(
							"Проверка резервной копии не выполнена",
							verifyError,
						),
					);
				}
			}
		},
		[staffToken, clinicToken, setError, setPersistenceIntegrity, setPersistenceHealth],
	);

	const downloadPersistenceExport = useCallback(async function downloadPersistenceExport() {
		if (useAppStore.getState().isPersistenceExporting) {
			setError("Дождитесь завершения текущего экспорта резервной копии.");
			return;
		}
		setIsPersistenceExporting(true);
		try {
			const currentAuth = authRef.current;
			const response = await fetchWithTimeout("/api/system/persistence/export", {
				cache: "no-store",
				headers: currentAuth?.denteClinicalReadHeaders
					? currentAuth.denteClinicalReadHeaders()
					: {},
			});
			if (!response.ok)
				throw new Error(
					await responseErrorMessage(
						response,
						"Экспорт резервной копии не выполнен",
					),
				);
			const blob = await response.blob();
			if (blob.size === 0)
				throw new Error("Сервер вернул пустой файл резервной копии.");
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			try {
				link.href = url;
				link.download = `dental-crm-state-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.json`;
				document.body.append(link);
				link.click();
			} finally {
				link.remove();
				URL.revokeObjectURL(url);
			}
			await loadPersistenceIntegrity({ silent: true });
			setError(null);
		} catch (exportError) {
			showToast(
				actionFailureToast(
					"Экспорт резервной копии не выполнен",
					getErrorStatus(exportError),
				),
				"error",
			);
			setError(
				operatorWorkflowFailureMessage(
					"Экспорт резервной копии не выполнен",
					exportError,
				),
			);
		} finally {
			setIsPersistenceExporting(false);
		}
	}, [staffToken, clinicToken, loadPersistenceIntegrity, setError, setIsPersistenceExporting]);

	const refreshBrowserContinuity = useCallback(
		async function refreshBrowserContinuity(
			options: { silent?: boolean } = {},
		) {
			try {
				setBrowserContinuity(await inspectBrowserContinuity());
			} catch (continuityError) {
				if (!options.silent) {
					showToast(
						"Не удалось проверить сохранность данных в браузере. Локальные черновики не изменились — попробуйте обновить страницу.",
						"error",
					);
					setError(
						browserCapabilityFailureMessage(
							"Проверка сохранности браузера не выполнена",
							continuityError,
						),
					);
				}
			}
		},
		[setError, setBrowserContinuity],
	);

	const loadLocalBridgeUsePlans = useCallback(
		async function loadLocalBridgeUsePlans(options: { silent?: boolean } = {}) {
			try {
				const currentAuth = authRef.current;
				const response = await fetchWithTimeout("/api/system/local-bridges/use-plans", {
					cache: "no-store",
					headers: currentAuth?.denteClinicalReadHeaders
						? currentAuth.denteClinicalReadHeaders()
						: {},
				});
				if (!response.ok)
					throw new Error(
						await responseErrorMessage(
							response,
							"План локального модуля недоступен",
						),
					);
				const rawPayload: unknown = unwrapApiEnvelope(await response.json());
				if (!isLocalBridgeUsePlansPayload(rawPayload)) {
					throw new Error("План локального модуля недоступен: некорректный формат ответа.");
				}
				const payload = rawPayload;
				setLocalBridgeUsePlans(payload);
				setLocalBridgeReadiness(payload.readiness);
			} catch (planError) {
				if (!options.silent) {
					showToast(
						actionFailureToast(
							"План локального модуля недоступен",
							getErrorStatus(planError),
						),
						"error",
					);
					setError(
						operatorWorkflowFailureMessage(
							"План локального модуля недоступен",
							planError,
						),
					);
				}
			}
		},
		[staffToken, clinicToken, setLocalBridgeUsePlans, setLocalBridgeReadiness, setError],
	);

	const requestBrowserStoragePersistence = useCallback(async function requestBrowserStoragePersistence() {
		if (
			typeof navigator === "undefined" ||
			!navigator.storage ||
			typeof navigator.storage.persist !== "function"
		) {
			setError("Постоянное хранилище браузера недоступно на этом устройстве.");
			return;
		}
		try {
			const granted = await navigator.storage.persist();
			await refreshBrowserContinuity({ silent: true });
			if (!granted) {
				setError(
					"Браузер не выдал постоянное хранилище. Локальные черновики работают, но устройство может очистить локальное хранилище при нехватке места.",
				);
			}
		} catch (storageError) {
			showToast(
				"Не удалось закрепить постоянное хранилище в браузере. Черновики продолжают работать локально — повторите позже или освободите место на устройстве.",
				"error",
			);
			setError(
				browserCapabilityFailureMessage(
					"Запрос постоянного хранилища не выполнен",
					storageError,
				),
			);
		}
	}, [refreshBrowserContinuity, setError]);

	useEffect(() => {
		ensureCrossTabSyncInitialized();
		const unSubVisit = onCrossTabVisitStatusChange((payload) => {
			if (typeof window !== "undefined") {
				emitClinicEvent("visit:status-changed", payload);
				emitClinicEvent("schedule:refresh-appointments", payload);
			}
		});
		const unSubBal = onCrossTabPatientBalanceChange((payload) => {
			if (typeof window !== "undefined") {
				emitClinicEvent("patient:balance-changed", payload);
				emitClinicEvent("billing:refresh", payload);
			}
		});
		const unSubEntity = onCrossTabClinicalEntityChange((event) => {
			invalidateCacheForClinicalEntity(event);
			if (typeof event === "object" && event !== null && "seqId" in event) {
				const rawSeq = Reflect.get(event, "seqId");
				if (typeof rawSeq === "number" && Number.isFinite(rawSeq)) {
					syncEngine.notifyServerSeq(rawSeq);
				}
			}
			if (typeof window !== "undefined") {
				emitClinicEvent("clinical:entity-sync", event);
			}
		});
		const unSubNetOnline = onClinicEvent("desktop:network-online", () => {
			void syncEngine.syncBidirectional().catch((syncErr: unknown) => {
				logger.warn("[OfflineSyncLogic] Reconnect bidirectional sync failed:", syncErr);
			});
		});
		return () => {
			unSubVisit();
			unSubBal();
			unSubEntity();
			unSubNetOnline();
		};
	}, []);

	return useMemo(() => {
		const appSnapshot = useAppStore.getState();
		return {
			isOnline,
			setIsOnline,
			localAutosaveReady,
			setLocalAutosaveReady,
			lastLocalSavedAt: appSnapshot.lastLocalSavedAt,
			setLastLocalSavedAt,
			browserContinuity,
			setBrowserContinuity,
			persistenceHealth: appSnapshot.persistenceHealth,
			setPersistenceHealth,
			persistenceIntegrity: appSnapshot.persistenceIntegrity,
			setPersistenceIntegrity,
			isPersistenceExporting,
			setIsPersistenceExporting,
			loadPersistenceHealth,
			loadPersistenceIntegrity,
			downloadPersistenceExport,
			refreshBrowserContinuity,
			requestBrowserStoragePersistence,
			localBridgeReadiness: appSnapshot.localBridgeReadiness,
			setLocalBridgeReadiness,
			localBridgeUsePlans: appSnapshot.localBridgeUsePlans,
			setLocalBridgeUsePlans,
			loadLocalBridgeUsePlans,
		};
	}, [
		isOnline,
		setIsOnline,
		localAutosaveReady,
		setLocalAutosaveReady,
		setLastLocalSavedAt,
		browserContinuity,
		setBrowserContinuity,
		setPersistenceHealth,
		setPersistenceIntegrity,
		isPersistenceExporting,
		setIsPersistenceExporting,
		loadPersistenceHealth,
		loadPersistenceIntegrity,
		downloadPersistenceExport,
		refreshBrowserContinuity,
		requestBrowserStoragePersistence,
		setLocalBridgeReadiness,
		setLocalBridgeUsePlans,
		loadLocalBridgeUsePlans,
	]);
}
