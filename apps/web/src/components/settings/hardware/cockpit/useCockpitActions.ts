import { useState } from "react";
import { KktLanPrinterService } from "../../../../services/hardware/kktLanPrinter.js";
import { fetchHardwareSensorStatusApi } from "../../../../services/hardware/hardwarePresets.js";
import { chairsideMemoryShield } from "../../../../services/storage/chairsideMemoryShield.js";
import { showToast } from "../../../GlobalToast.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import { settingsRequestRawResult } from "../../../../services/settingsApi.js";

interface Options {
	onTestHotFolder?: (() => void) | undefined;
	hotFolderStatus?: string | undefined;
}

export function useCockpitActions({ onTestHotFolder, hotFolderStatus }: Options) {
	const [kktStatus, setKktStatus] = useState<string | null>(null);
	const [kktLoading, setKktLoading] = useState(false);
	const [hotFolderLoading, setHotFolderLoading] = useState(false);
	const [telephonyStatus, setTelephonyStatus] = useState<string | null>(null);
	const [telephonyLoading, setTelephonyLoading] = useState(false);
	const [testPrintLoading, setTestPrintLoading] = useState(false);
	const [isLanQrOpen, setIsLanQrOpen] = useState(false);

	const handleTestKkt = async () => {
		setKktLoading(true);
		try {
			const res = await KktLanPrinterService.checkDeviceHealth();
			const info = res.online
				? `ККТ в сети (${res.modelName || "АТОЛ 27Ф"}, ${res.latencyMs} мс, бумага: ${res.paperOk ? "норма" : "мало"})`
				: `ККТ: ${res.error || "Нет связи по локальной сети"}`;
			setKktStatus(info);
			showToast(info, res.online ? "success" : "error");
		} catch (err) {
			setKktStatus(`Ошибка ККТ: ${err instanceof Error ? err.message : String(err)}`);
			showToast("Ошибка связи с ККТ", "error");
		} finally {
			setKktLoading(false);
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
		try {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 2000);
			let isOnline = false;
			let info = "";
			try {
				const res = await settingsRequestRawResult(
					"GET",
					"/api/telephony/sip/status",
					undefined,
					{ signal: controller.signal },
				);
				clearTimeout(timer);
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
				clearTimeout(timer);
				const isAbort = fetchErr instanceof Error && fetchErr.name === "AbortError";
				info = isAbort ? "Таймаут подключения к АТС шлюзу" : "АТС шлюз недоступен по сети";
			}
			setTelephonyStatus(info);
			showToast(info, isOnline ? "success" : "warning");
		} catch (err) {
			const msg = `Ошибка АТС: ${err instanceof Error ? err.message : String(err)}`;
			setTelephonyStatus(msg);
			showToast(msg, "error");
		} finally {
			setTelephonyLoading(false);
		}
	};

	const handleTestPrint = async () => {
		setTestPrintLoading(true);
		try {
			const res = await settingsRequestRawResult("POST", "/api/hardware/test-print", {
				deviceType: "label_printer",
				interface: "network_raw_tcp",
				ipAddress: "127.0.0.1",
				rawTcpPort: 9100,
				customMessage: "DENTE CRM Test Print",
			});
			showToast(
				res.ok
					? "Тестовая печать отправлена на порт 9100"
					: "Сетевой принтер 9100 не ответил — проверьте питание и сеть",
				res.ok ? "success" : "warning",
			);
		} catch (err: unknown) {
			clientLogger.warn("[useCockpitActions] Test print failed", err);
			showToast("Не удалось отправить тестовую печать на порт 9100 — проверьте связь с принтером", "error");
		} finally {
			setTestPrintLoading(false);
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
