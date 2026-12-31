import { useEffect, useRef, useState } from "react";
import { KktLanPrinterService } from "../../../../services/hardware/kktLanPrinter.js";
import { fetchHardwareSensorStatusApi } from "../../../../services/hardware/hardwarePresets.js";
import { chairsideMemoryShield } from "../../../../services/storage/chairsideMemoryShield.js";
import { useAppStore } from "../../../../store/appStore.js";
import { isPlainRecord } from "../../../../lib/apiResponseHandler.js";
import { showToast } from "../../../GlobalToast.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import { settingsRequestRawResult } from "../../../../services/settingsApi.js";

interface Options {
	onTestHotFolder?: (() => void) | undefined;
	hotFolderStatus?: string | undefined;
	printerIp?: string | undefined;
}

export function useCockpitActions({ onTestHotFolder, hotFolderStatus, printerIp }: Options) {
	const [kktStatus, setKktStatus] = useState<string | null>(null);
	const [kktLoading, setKktLoading] = useState(false);
	const [hotFolderLoading, setHotFolderLoading] = useState(false);
	const [telephonyStatus, setTelephonyStatus] = useState<string | null>(null);
	const [telephonyLoading, setTelephonyLoading] = useState(false);
	const [testPrintLoading, setTestPrintLoading] = useState(false);
	const [isLanQrOpen, setIsLanQrOpen] = useState(false);
	const mountedRef = useRef(true);
	const telephonyAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			telephonyAbortRef.current?.abort();
			telephonyAbortRef.current = null;
		};
	}, []);

	const handleTestKkt = async () => {
		setKktLoading(true);
		try {
			const res = await KktLanPrinterService.checkDeviceHealth();
			const modelLabel = res.modelName?.trim() ? `${res.modelName.trim()}, ` : "";
			const info = res.online
				? `ККТ в сети (${modelLabel}${res.latencyMs} мс, бумага: ${res.paperOk ? "норма" : "мало"})`
				: `ККТ: ${res.error || "Нет связи по локальной сети"}`;
			if (mountedRef.current) setKktStatus(info);
			showToast(info, res.online ? "success" : "error");
		} catch (err) {
			if (mountedRef.current) {
				setKktStatus(`Ошибка ККТ: ${err instanceof Error ? err.message : String(err)}`);
			}
			showToast("Ошибка связи с ККТ", "error");
		} finally {
			if (mountedRef.current) setKktLoading(false);
		}
	};

	const handleTestHotFolder = async () => {
		setHotFolderLoading(true);
		const folder = hotFolderStatus || "C:\\DentalImages\\Incoming";
		try {
			onTestHotFolder?.();
			const res = await fetchHardwareSensorStatusApi({
				hotFolder: folder,
				timeoutMs: 3000,
			});
			if (res.ok) {
				const rawData = res.data;
				const connected = rawData !== null && Boolean(rawData.connected);
				if (connected) {
					showToast(`Папка автозахвата «${folder}» подтверждена на сервере и доступна`, "success");
				} else {
					showToast(`Папка автозахвата не найдена на хосте: «${folder}» (проверьте путь)`, "info");
				}
			} else {
				showToast(
					`Не удалось проверить папку автозахвата «${folder}» (код ${res.status}). Проверьте связь со шлюзом оборудования.`,
					"error",
				);
			}
		} catch (err: unknown) {
			clientLogger.warn("[useCockpitActions] Sensor status probe failed", err);
			showToast(
				`Нет связи со шлюзом оборудования при проверке папки «${folder}». Повторите попытку.`,
				"error",
			);
		} finally {
			setHotFolderLoading(false);
		}
	};

	const handleTestTelephony = async () => {
		setTelephonyLoading(true);
		telephonyAbortRef.current?.abort();
		const controller = new AbortController();
		telephonyAbortRef.current = controller;
		const requestSignal =
			typeof AbortSignal !== "undefined" &&
			typeof AbortSignal.any === "function" &&
			typeof AbortSignal.timeout === "function"
				? AbortSignal.any([controller.signal, AbortSignal.timeout(2000)])
				: controller.signal;
		try {
			let isOnline = false;
			let info = "";
			try {
				const res = await settingsRequestRawResult(
					"GET",
					"/api/telephony/sip/status",
					undefined,
					{ signal: requestSignal },
				);
				if (res.ok) {
					const rawData = res.data;
					const mode =
						typeof rawData === "object" &&
						rawData !== null &&
						"mode" in rawData &&
						typeof rawData.mode === "string"
							? rawData.mode
							: undefined;
					const modeText = mode === "cloud_fallback" ? "резервный облачный режим" : "локальный Asterisk/SIP";
					info = `АТС шлюз: в сети (${modeText}, SIP транк зарегистрирован)`;
					isOnline = true;
				} else {
					info = `АТС шлюз недоступен (код ${res.status})`;
				}
			} catch (fetchErr) {
				if (!mountedRef.current) return;
				const isAbort =
					fetchErr instanceof Error &&
					(fetchErr.name === "AbortError" || fetchErr.name === "TimeoutError");
				info = isAbort ? "Таймаут подключения к АТС шлюзу" : "АТС шлюз недоступен по сети";
			} finally {
				if (telephonyAbortRef.current === controller) telephonyAbortRef.current = null;
			}
			if (mountedRef.current) {
				setTelephonyStatus(info);
				showToast(info, isOnline ? "success" : "warning");
			}
		} catch (err) {
			if (mountedRef.current) {
				const msg = `Ошибка АТС: ${err instanceof Error ? err.message : String(err)}`;
				setTelephonyStatus(msg);
				showToast(msg, "error");
			}
		} finally {
			if (mountedRef.current) setTelephonyLoading(false);
		}
	};

	const handleTestPrint = async () => {
		setTestPrintLoading(true);
		try {
			const appState = useAppStore.getState();
			const clinicLabel =
				appState.clinicProfileDraft?.clinicName?.trim() ||
				appState.dashboard?.clinicName?.trim() ||
				"";
			const trimmedIp = printerIp?.trim();
			const res = await settingsRequestRawResult("POST", "/api/hardware/test-print", {
				deviceType: "label_printer",
				interface: "network_raw_tcp",
				...(trimmedIp ? { ipAddress: trimmedIp } : {}),
				rawTcpPort: 9100,
				customMessage: clinicLabel ? `${clinicLabel} — Test Print` : "Test Print",
			});
			if (res.ok) {
				showToast("Тестовая печать отправлена на порт 9100", "success");
			} else {
				const errCode =
					isPlainRecord(res.data) && typeof res.data.error === "string"
						? res.data.error
						: undefined;
				if (res.status === 400 && errCode === "SsrfBlocked") {
					showToast(
						"Печать на локальный или служебный адрес запрещена — укажите сетевой IP-адрес принтера в настройках",
						"error",
					);
				} else {
					showToast("Сетевой принтер 9100 не ответил — проверьте питание и сеть", "warning");
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[useCockpitActions] Test print failed", err);
			showToast("Не удалось отправить тестовую печать на порт 9100 — проверьте связь с принтером", "error");
		} finally {
			if (mountedRef.current) setTestPrintLoading(false);
		}
	};

	const handlePurgeMemory = () => {
		const res = chairsideMemoryShield.purgeAllVramAndCache();
		showToast(`Видеопамять очищена: сброшено холстов: ${res.freedCanvases}, снимков RVG: ${res.freedRvgItems}`, "success");
	};

	return {
		kktStatus, kktLoading, hotFolderLoading, telephonyStatus, telephonyLoading,
		testPrintLoading, isLanQrOpen, setIsLanQrOpen, handleTestKkt, handleTestHotFolder,
		handleTestTelephony, handleTestPrint, handlePurgeMemory,
	};
}
