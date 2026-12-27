/**
 * @file mcpSensorHandlers.ts
 * @description Обработчики вызовов сканеров Честный Знак и TWAIN-сенсоров клиники.
 */

import { parseChestnyZnakDataMatrix } from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { isHwAgentConfigured, requestHwAgent } from "./hwAgentClient.js";

export interface ScannedBarcodeRecord {
	barcode: string;
	timestamp: string;
	symbology: string;
	gtin?: string | undefined;
	serial?: string | undefined;
}

let lastScannedBarcode: ScannedBarcodeRecord | null = null;

export function setLastScannedBarcode(record: ScannedBarcodeRecord | null): void {
	lastScannedBarcode = record;
}

export function getLastScannedBarcode(): ScannedBarcodeRecord | null {
	return lastScannedBarcode;
}

export async function getLastScannedBarcodeAsync(): Promise<ScannedBarcodeRecord | null> {
	if (isHwAgentConfigured()) {
		const res = await requestHwAgent("GET", "/api/hw/scanner/last");
		if (res.ok && res.data.ok !== false && isPlainRecord(res.data.record)) {
			const rec = res.data.record;
			if (typeof rec.barcode === "string" && rec.barcode.length > 0) {
				const remoteRecord: ScannedBarcodeRecord = {
					barcode: rec.barcode,
					timestamp: typeof rec.timestamp === "string" ? rec.timestamp : new Date().toISOString(),
					symbology: typeof rec.symbology === "string" ? rec.symbology : "GS1 DataMatrix",
					gtin: typeof rec.gtin === "string" ? rec.gtin : undefined,
					serial: typeof rec.serial === "string" ? rec.serial : undefined,
				};
				lastScannedBarcode = remoteRecord;
				return remoteRecord;
			}
		}
	}
	return lastScannedBarcode;
}

export async function handleScannerCall(toolName: string, args: Record<string, unknown>) {
	if (toolName === "parse_chestny_znak") {
		const barcode = String(args.rawBarcode || "").trim();
		if (!barcode) return { success: false, error: "Ошибка сканирования: строка штрихкода пуста." };
		const parsed = parseChestnyZnakDataMatrix(barcode);
		let gtin = parsed.gtin;
		let serial = parsed.serialNumber;
		const serialMatch = barcode.match(/(?:21|\(21\))([a-zA-Z0-9_-]+?)(?:91|92|\(91\)|\(92\)|$)/);
		if (serialMatch && (!serial || serial.includes("91") || serial.includes("92"))) serial = serialMatch[1];
		if (!gtin) {
			const gtinMatch = barcode.match(/(?:01|\(01\))(\d{14})/);
			if (gtinMatch) gtin = gtinMatch[1];
		}

		if (parsed.isValid || gtin || serial) {
			lastScannedBarcode = {
				barcode,
				timestamp: new Date().toISOString(),
				symbology: "GS1 DataMatrix",
				gtin: gtin || undefined,
				serial: serial || undefined,
			};
		}

		return {
			success: true,
			data: {
				raw: barcode,
				gtin: gtin || undefined,
				serial: serial || undefined,
				cryptoKey: parsed.cryptoKey,
				cryptoTail: parsed.cryptoTail,
				matchedTradeName: parsed.matchedTradeName,
				matchedProduct: parsed.matchedProduct,
				system: "Честный Знак (МДЛП / 54-ФЗ)",
				validGs1: parsed.isValid,
				checksumError: parsed.isValid ? undefined : parsed.errorMessage,
			},
		};
	}
	if (toolName === "get_last_scanned_barcode") {
		const record = await getLastScannedBarcodeAsync();
		if (!record) {
			return {
				success: false,
				status: isHwAgentConfigured() ? "NO_BARCODE_SCANNED" : "NO_BARCODE_SCANNED",
				error: "Буфер 2D-сканера пуст: штрихкод ещё не был отсканирован (NO_BARCODE_SCANNED).",
			};
		}
		return {
			success: true,
			data: { ...record },
		};
	}
	return null;
}

export async function handleTwainCall(toolName: string, args: Record<string, unknown>) {
	if (toolName === "list_devices") {
		if (!isHwAgentConfigured()) {
			return {
				success: false,
				status: "DESKTOP_AGENT_UNREACHABLE",
				data: { devices: [] },
				message: "Локальный агент оборудования DENTE Desktop не подключён.",
				error: "TWAIN-мост недоступен: запустите приложение DENTE Desktop (DESKTOP_AGENT_UNREACHABLE).",
			};
		}
		const res = await requestHwAgent("GET", "/api/hw/twain/devices");
		if (!res.ok) {
			return {
				success: false,
				status: res.code,
				data: { devices: [] },
				error: res.error,
			};
		}
		const devices = Array.isArray(res.data.devices) ? res.data.devices : [];
		return {
			success: true,
			data: { devices },
			message: devices.length > 0 ? `Найдено датчиков и сканеров: ${devices.length}.` : "Подключённые датчики и сканеры не обнаружены.",
		};
	}
	if (toolName === "acquire_frame") {
		if (!isHwAgentConfigured()) {
			return {
				success: false,
				status: "DESKTOP_AGENT_UNREACHABLE",
				message: "Визиограф не обнаружен",
				error: "Локальный агент DENTE Desktop недоступен для захвата кадра с датчика (DESKTOP_AGENT_UNREACHABLE).",
			};
		}
		const deviceId = typeof args.deviceId === "string" && args.deviceId.trim() ? args.deviceId.trim() : undefined;
		const res = await requestHwAgent("POST", "/api/hw/twain/acquire", {
			...(deviceId ? { deviceId } : {}),
		});
		if (!res.ok) {
			return {
				success: false,
				status: res.code === "DESKTOP_AGENT_ERROR" ? "DEVICE_NOT_CONNECTED" : res.code,
				error: res.error,
			};
		}
		if (res.data.success !== true) {
			return {
				success: false,
				status: typeof res.data.status === "string" && res.data.status ? res.data.status : "DEVICE_NOT_CONNECTED",
				error: typeof res.data.error === "string" && res.data.error ? res.data.error : "Визиограф не передал снимок (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				filePath: typeof res.data.filePath === "string" ? res.data.filePath : undefined,
				dataBase64: typeof res.data.dataBase64 === "string" ? res.data.dataBase64 : undefined,
				deviceId,
				vendor: typeof res.data.vendor === "string" ? res.data.vendor : undefined,
				source: typeof res.data.source === "string" ? res.data.source : undefined,
			},
		};
	}
	return null;
}
