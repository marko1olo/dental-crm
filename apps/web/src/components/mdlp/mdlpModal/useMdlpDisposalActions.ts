import { useEffect, useRef, useState } from "react";
import {
	type ChestnyZnakScannedItem,
	createChestnyZnakScannedItem,
	generateUuidV7,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";
import { useAppStore } from "../../../store/appStore.js";
import { logger } from "../../../utils/logger.js";
import {
	clearMdlpQueueApi,
	removeMdlpQueueItemApi,
	submitMdlpBatchDisposalRawApi,
} from "../mdlpApiClient.js";
import {
	type MdlpOfflinePackage,
	createShiftCarpulesBatch,
	EMERGENCY_DISPENSE_PRESETS,
	submitMdlpBarcodeScan,
	syncMdlpQueueToBackend,
	fetchMdlpLiveQueue,
	fetchMdlpStatus,
	fetchMdlpInStockItems,
} from "../mdlpScanningPresets.js";
import { playMdlpBeep } from "../mdlpAudio.js";
import type { MdlpScanMode } from "./types.js";

function getActiveStaffName(): string {
	try {
		if (typeof localStorage === "undefined") return "Дежурный врач-стоматолог";
		const cached =
			localStorage.getItem("dente_cached_active_staff_user") ||
			localStorage.getItem("dental-crm:active-user:v1");
		if (cached) {
			const parsed: unknown = JSON.parse(cached);
			if (parsed && typeof parsed === "object") {
				const fullName: unknown = Reflect.get(parsed, "fullName");
				const name: unknown = Reflect.get(parsed, "name");
				if (typeof fullName === "string" && fullName) return fullName;
				if (typeof name === "string" && name) return name;
			}
		}
	} catch (err: unknown) {
		logger.warn("[useMdlpDisposalActions] Failed to read staff name from storage", err);
	}
	return "Дежурный врач-стоматолог";
}

export function useMdlpDisposalActions(
	isOpen: boolean, mode: MdlpScanMode, docNum: string, docDate: string,
	patientId: string | null | undefined, visitId: string | null | undefined, doctorId: string | null | undefined,
	scannedItems: readonly ChestnyZnakScannedItem[],
	setScannedItems: React.Dispatch<React.SetStateAction<readonly ChestnyZnakScannedItem[]>>,
	onDeferredDisposalProp?: ((pkg: MdlpOfflinePackage) => void) | undefined,
) {
	// [MDL-02] Статус связи с Честным Знаком проверяется через реальный health-check бэкенда (/api/mdlp/status)
	const [crptStatus, setCrptStatus] = useState<"online" | "degraded" | "offline">("offline");
	const [crptMessage, setCrptMessage] = useState<string>("Проверка связи с Честным Знаком...");
	const [offlineQueue, setOfflineQueue] = useState<MdlpOfflinePackage[]>([]);
	const [showOfflineDrawer, setShowOfflineDrawer] = useState(false);
	const [showEmergencyScannerBypass, setShowEmergencyScannerBypass] = useState(false);
	const disposalIdempotencyKeyRef = useRef<string | null>(null);
	const hasLoadedInitialQueueRef = useRef(false);

	useEffect(() => {
		if (!isOpen) {
			disposalIdempotencyKeyRef.current = null;
			hasLoadedInitialQueueRef.current = false;
			return;
		}
		const controller = new AbortController();
		fetchMdlpStatus(controller.signal)
			.then((statusInfo) => {
				setCrptStatus(statusInfo.status);
				setCrptMessage(statusInfo.message);
			})
			.catch((err: unknown) => {
				if (err instanceof DOMException && err.name === "AbortError") return;
				logger.warn("[useMdlpDisposalActions] fetchMdlpStatus failed:", err);
				setCrptStatus("offline");
				setCrptMessage("Не удалось проверить связь с системой маркировки");
			});

		if (!hasLoadedInitialQueueRef.current) {
			hasLoadedInitialQueueRef.current = true;
			fetchMdlpLiveQueue(controller.signal)
				.then((live) => {
					if (live.length > 0) setOfflineQueue(live);
				})
				.catch((err: unknown) => {
					if (err instanceof DOMException && err.name === "AbortError") return;
					logger.warn("[useMdlpDisposalActions] fetchMdlpLiveQueue failed:", err);
					showToast("Не удалось загрузить сохранённую очередь МДЛП", "warning");
				});
		}
		return () => controller.abort();
	}, [isOpen]);

	useEffect(() => {
		disposalIdempotencyKeyRef.current = null;
	}, [scannedItems]);

	const resolveStoreClinicTz = (): string => {
		const storeState = useAppStore.getState();
		const rawTz =
			storeState.clinicProfileDraft?.timezone ?? storeState.dashboard?.clinicSettings?.profile?.timezone;
		return typeof rawTz === "string" && isValidIanaTimeZone(rawTz.trim())
			? rawTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	};

	const handleDeferredDisposal = async () => {
		const clinicTz = resolveStoreClinicTz();
		let itemsToQueue = scannedItems;
		if (itemsToQueue.length === 0) {
			if (isDemoShowcaseMode()) {
				itemsToQueue = createShiftCarpulesBatch(10, clinicTz).map((it) => ({
					...it,
					tradeName: `${it.tradeName} [ДЕМО]`,
				}));
				setScannedItems(itemsToQueue);
			} else {
				showToast("Нет отсканированных упаковок для списания. Отсканируйте DataMatrix сканером.", "warning");
				return;
			}
		}

		const pkgId = `MDLP-${Date.now().toString(36).toUpperCase()}`;
		const newPkg: MdlpOfflinePackage = {
			id: pkgId,
			createdAt: formatInClinicTz(new Date(), clinicTz, "HH:mm"),
			docNum: docNum || `АКТ-ВЫБЫТИЕ-${pkgId}`,
			docDate, mode, itemsCount: itemsToQueue.length,
			totalCostRub: itemsToQueue.reduce((acc, it) => acc + (it.costRub ?? 0), 0),
			items: itemsToQueue, status: "queued", reason: "Списание при оказании медпомощи",
			patientId: patientId ?? undefined, visitId: visitId ?? undefined,
			idempotencyKey: generateUuidV7(),
		};
		const updated = [newPkg, ...offlineQueue];
		setOfflineQueue(updated);
		onDeferredDisposalProp?.(newPkg); playMdlpBeep(true);
		showToast(`Пакет #${pkgId} сохранен в офлайн-буфер (${itemsToQueue.length} упак.)`, "success");
	};

	const handleQuickShiftCarpulesDisposal = async () => {
		// [MDL-01/02] Проверяем реальные препараты на складе клиники
		try {
			const realItems = await fetchMdlpInStockItems(10);
			if (realItems.length > 0) {
				setScannedItems((prev) => [...realItems, ...prev]);
				playMdlpBeep(true);
				showToast(`Списано ${realItems.length} карпул анестетика со склада клиники (партии FEFO)`, "success");
				return;
			}
		} catch (err: unknown) {
			logger.warn("[useMdlpDisposalActions] fetchMdlpInStockItems failed", err);
			playMdlpBeep(false);
			showToast(
				err instanceof Error
					? `${err.message}. Проверьте доступ и повторите попытку.`
					: "Не удалось загрузить остатки маркировки. Проверьте связь и повторите попытку.",
				"error",
			);
			return;
		}

		// Если на складе нет или включен демонстрационный режим
		if (isDemoShowcaseMode()) {
			const batch = createShiftCarpulesBatch(10, resolveStoreClinicTz()).map((it) => ({
				...it,
				tradeName: `${it.tradeName} [ДЕМО]`,
			}));
			setScannedItems((prev) => [...batch, ...prev]);
			playMdlpBeep(true);
			showToast("[ДЕМО-РЕЖИМ] Добавлено 10 образцов карпул для демонстрации списания смены", "info");
		} else {
			playMdlpBeep(false);
			showToast("На складе нет зарегистрированных медикаментов. Отсканируйте DataMatrix 2D сканером.", "warning");
		}
	};

	const handleEmergencyDispense = (preset: (typeof EMERGENCY_DISPENSE_PRESETS)[0]) => {
		const isDemo = isDemoShowcaseMode();
		const name = isDemo ? `${preset.shortName} [ДЕМО]` : preset.shortName;
		const parsedItem = createChestnyZnakScannedItem(preset.code, { costRub: preset.cost });
		const newItem: ChestnyZnakScannedItem = {
			...parsedItem,
			tradeName: name,
			costRub: preset.cost,
		};
		setScannedItems((prev) => [newItem, ...prev]);
		playMdlpBeep(true);
		showToast(`Аварийная выдача: ${name} выдан врачу`, "success");
		void submitMdlpBarcodeScan(preset.code, true)
			.then((scanRes) => {
				if (!scanRes.success) {
					showToast(
						scanRes.error || "Не удалось зафиксировать аварийную выдачу в журнале МДЛП",
						"warning",
					);
				}
			})
			.catch((err: unknown) => {
				showToast(
					err instanceof Error ? err.message : "Ошибка отправки аварийной выдачи в МДЛП",
					"error",
				);
			});
	};

	const handleSyncOfflineQueue = async () => {
		if (offlineQueue.length === 0) {
			showToast("Офлайн-буфер пуст — нет пакетов на отправку", "info"); return;
		}
		const result = await syncMdlpQueueToBackend(offlineQueue);
		setOfflineQueue(result.updatedQueue);
		if (result.syncedCount > 0 && result.failedCount === 0) {
			showToast(`Синхронизировано пакетов: ${result.syncedCount}`, "success");
		} else if (result.syncedCount > 0 && result.failedCount > 0) {
			showToast(
				`Синхронизировано: ${result.syncedCount}, не удалось отправить: ${result.failedCount}`,
				"warning",
			);
		} else {
			showToast(
				`Не удалось синхронизировать пакеты (${result.failedCount}). Проверьте связь и повторите попытку.`,
				"error",
			);
		}
	};

	const handleConfirmDisposal = async () => {
		let itemsToDispose = scannedItems;
		if (itemsToDispose.length === 0) {
			if (isDemoShowcaseMode()) {
				itemsToDispose = createShiftCarpulesBatch(10, resolveStoreClinicTz()).map((it) => ({
					...it,
					tradeName: `${it.tradeName} [ДЕМО]`,
				}));
				setScannedItems(itemsToDispose);
			} else {
				showToast("Нет отсканированных медикаментов для подтверждения списания.", "warning");
				return;
			}
		}

		playMdlpBeep(true);
		const idempotencyKey = disposalIdempotencyKeyRef.current ?? generateUuidV7();
		disposalIdempotencyKeyRef.current = idempotencyKey;
		const staffName = getActiveStaffName();
		try {
			const res = await submitMdlpBatchDisposalRawApi(
				{
					docNum,
					docDate,
					patientId: patientId ?? undefined,
					visitId: visitId ?? undefined,
					doctorId: doctorId ?? undefined,
					doctorName: staffName,
					reason: "Списание при оказании медпомощи",
					items: itemsToDispose.map((it) => ({
						rawBarcode: it.rawBarcode,
						sgtin: it.sgtin,
						costRub: it.costRub,
					})),
				},
				{ idempotencyKey },
			);

			if (!res.ok) {
				let serverMessage = `Ошибка сервера (${res.status})`;
				try {
					const rawErrBody: unknown = await res.json();
					const unwrappedErr = unwrapApiEnvelope(rawErrBody);
					const errObj = isPlainRecord(unwrappedErr) ? unwrappedErr : isPlainRecord(rawErrBody) ? rawErrBody : null;
					if (errObj && typeof errObj.message === "string" && errObj.message.trim()) {
						serverMessage = errObj.message;
					}
				} catch (parseErr: unknown) {
					logger.warn("[useMdlpDisposalActions] Failed to parse batch-disposal error response", parseErr);
				}
				if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
					playMdlpBeep(false);
					showToast(serverMessage, "error");
					return;
				}
				throw new Error(serverMessage);
			}

			disposalIdempotencyKeyRef.current = null;
			showToast(
				`Списание подтверждено: ${itemsToDispose.length} упаковок зафиксировано`,
				"success",
			);
			setScannedItems([]);
		} catch (error: unknown) {
			const errMessage = error instanceof Error ? error.message : "Сбой сетевого соединения";
			const pkgId = `MDLP-${Date.now().toString(36).toUpperCase()}`;
			const offlinePkg: MdlpOfflinePackage = {
				id: pkgId,
				createdAt: formatInClinicTz(new Date(), resolveStoreClinicTz(), "HH:mm"),
				docNum: docNum || `АКТ-ВЫБЫТИЕ-${pkgId}`,
				docDate,
				mode,
				itemsCount: itemsToDispose.length,
				totalCostRub: itemsToDispose.reduce((acc, it) => acc + (it.costRub ?? 0), 0),
				items: itemsToDispose,
				status: "queued",
				reason: "Списание при оказании медпомощи (сохранено в офлайн-буфер при сетевом сбое)",
				patientId: patientId ?? undefined,
				visitId: visitId ?? undefined,
				idempotencyKey,
			};
			const updated = [offlinePkg, ...offlineQueue];
			setOfflineQueue(updated);
			showToast(
				`Сбой связи с сервером (${errMessage}). Пакет сохранён в офлайн-буфер (${itemsToDispose.length} упак.)`,
				"warning",
			);
		}
	};

	const handleRemoveOfflinePackage = async (pkg: MdlpOfflinePackage) => {
		const targetItemId = pkg.items[0]?.sgtin || pkg.id;
		try {
			await removeMdlpQueueItemApi(targetItemId);
			setOfflineQueue((prev) => prev.filter((item) => item.id !== pkg.id));
			showToast("Позиция убрана из очереди списания", "info");
		} catch (err: unknown) {
			logger.warn("[useMdlpDisposalActions] removeMdlpQueueItemApi failed:", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось убрать позицию из очереди маркировки. Повторите попытку.",
				"error",
			);
		}
	};

	const handleClearOfflineQueue = async () => {
		if (offlineQueue.length === 0) {
			showToast("Очередь списания уже пуста", "info");
			return;
		}
		try {
			const res = await clearMdlpQueueApi();
			setOfflineQueue([]);
			showToast(
				res.clearedCount > 0
					? `Очередь очищена: возвращено в остатки ${res.clearedCount}`
					: "Очередь списания очищена",
				"info",
			);
		} catch (err: unknown) {
			logger.warn("[useMdlpDisposalActions] clearMdlpQueueApi failed:", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось очистить очередь маркировки. Повторите попытку.",
				"error",
			);
		}
	};

	return {
		crptStatus, crptMessage, offlineQueue, setOfflineQueue, showOfflineDrawer, setShowOfflineDrawer,
		showEmergencyScannerBypass, setShowEmergencyScannerBypass,
		handleDeferredDisposal, handleQuickShiftCarpulesDisposal, handleEmergencyDispense,
		handleSyncOfflineQueue, handleRemoveOfflinePackage, handleClearOfflineQueue, handleConfirmDisposal, playBeep: playMdlpBeep,
	};
}
