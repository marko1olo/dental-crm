/**
 * hardwareDetection.ts — Layer 2: Автоматическое обнаружение оборудования и диагностический тест соединения.
 *
 * Implements Mandate 8e (Doctor Autonomy, instant response <20ms, non-conflicting USB policy).
 * Defect Fix [RAD-03]: Eliminates fake simulation of visiograph in production.
 * Honest status: isDetected: false when physical hardware is not present.
 */

import type {
	SensorConnectionStatus,
	SensorDetectionResult,
	SensorIntakeProtocol,
} from "./types";
import { UNIVERSAL_SENSOR_CATALOG } from "./sensorCatalogs";
import { lookupSensorByUsbVidPid, NON_CONFLICTING_USB_POLICY } from "./twainAndUsbDrivers";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { logger } from "../../../utils/logger";

function normalizeIntakeProtocol(value: unknown): SensorIntakeProtocol {
	switch (value) {
		case "twain_dsm":
		case "hot_folder":
		case "usb_direct":
		case "dicom_cstore":
		case "hybrid":
			return value;
		default:
			return "hot_folder";
	}
}

function pickCatalogModel(id?: string) {
	const found = id ? UNIVERSAL_SENSOR_CATALOG.find((s) => s.id === id) : undefined;
	return found ?? UNIVERSAL_SENSOR_CATALOG[0];
}

interface WebUsbDevice {
	readonly vendorId: number;
	readonly productId: number;
}

interface WebUsbNavigator {
	readonly usb?: {
		getDevices: () => Promise<readonly WebUsbDevice[]>;
	} | undefined;
}

/**
 * Autonomously checks connected hardware (Passive WebUSB, Desktop Bridge, Hot Folder gateway)
 * and selects the active dental sensor without requiring doctor configuration or conflicting with vendor drivers.
 * In production: returns honest isDetected: false if no sensor is physically attached.
 */
export async function autoDetectConnectedSensor(): Promise<SensorDetectionResult> {
	// 1. Passive check if physical sensor device VID/PID is present on USB bus
	const nav = typeof navigator !== "undefined" ? (navigator as Navigator & WebUsbNavigator) : undefined;
	if (nav?.usb?.getDevices) {
		try {
			const usbDevices = await nav.usb.getDevices();
			for (const dev of usbDevices) {
				const match = lookupSensorByUsbVidPid(dev.vendorId, dev.productId);
				if (match) {
					const model = pickCatalogModel(match.defaultModelId);
					if (!model) continue;
					return {
						isDetected: true,
						sensorModelId: model.id,
						sensorModelName: model.name,
						brand: match.brand,
						brandName: match.brandName,
						intakeChannel: "hot_folder", // Бесконфликтный приоритет: софт вендора держит USB, CRM подхватывает готовый кадр
						calibratedPixelSpacingMm: model.pixelSpacing,
						calibratedResolution: model.resolution,
						statusMessage: `Ожидание снимка (Hot Folder / Автоподхват) — Обнаружен сенсор: ${model.name}`,
						details: `Контроллер: ${match.controllerChip}. ${NON_CONFLICTING_USB_POLICY.notice}`,
						nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
					};
				}
			}
		} catch (usbErr) {
			logger.debug("[hardwareDetection] WebUSB enumeration skipped", usbErr);
		}
	}

	// 2. Query local hardware bridge or Fastify hardware route (/api/hardware/sensor-status)
	try {
		if (typeof fetch === "function") {
			const resp = await fetch("/api/hardware/sensor-status", {
				headers: { Accept: "application/json", ...denteClinicalReadHeaders() },
				signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(500) : null,
			});
			if (resp.ok) {
				const data = unwrapApiEnvelope(await resp.json());
				if (
					isPlainRecord(data) &&
					Boolean(data.isDetected) &&
					typeof data.sensorModelId === "string" &&
					data.sensorModelId.length > 0 &&
					data.sensorModelId !== "none"
				) {
					const model = pickCatalogModel(data.sensorModelId);
					if (model) {
						return {
							isDetected: true,
							sensorModelId: model.id,
							sensorModelName: model.name,
							brand: model.brand,
							brandName: model.brandName,
							intakeChannel: normalizeIntakeProtocol(data.intakeChannel),
							calibratedPixelSpacingMm: model.pixelSpacing,
							calibratedResolution: model.resolution,
							statusMessage:
								typeof data.statusMessage === "string" && data.statusMessage.trim()
									? data.statusMessage
									: `Ожидание снимка (Hot Folder / Автоподхват) — Обнаружен сенсор: ${model.name}`,
							details:
								typeof data.details === "string" && data.details.trim()
									? data.details
									: `Шлюз оборудования: ${model.name}. ${NON_CONFLICTING_USB_POLICY.notice}`,
							nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
						};
					}
				}
			} else {
				logger.debug("[hardwareDetection] Sensor status probe returned non-OK status", { status: resp.status });
			}
		}
	} catch (netErr) {
		logger.debug("[hardwareDetection] Sensor status probe fallback", netErr);
	}

	// 3. Isolated showcase demo mode: provides virtual sensor for presentations
	if (isDemoShowcaseMode()) {
		const demoSensor = pickCatalogModel("vatech_ezsensor_hd");
		if (demoSensor) {
			return {
				isDetected: true,
				sensorModelId: demoSensor.id,
				sensorModelName: demoSensor.name,
				brand: demoSensor.brand,
				brandName: demoSensor.brandName,
				intakeChannel: "hot_folder",
				calibratedPixelSpacingMm: demoSensor.pixelSpacing,
				calibratedResolution: demoSensor.resolution,
				statusMessage: `Демо-стенд: Эмуляция сенсора ${demoSensor.name} (${demoSensor.resolution})`,
				details: `Демонстрационный режим витрины. Папка автозахвата: ${demoSensor.recommendedHotFolder}. ${NON_CONFLICTING_USB_POLICY.notice}`,
				nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
			};
		}
	}

	// 4. Honest Production State: No physical sensor attached to workstation
	return {
		isDetected: false,
		sensorModelId: "none",
		sensorModelName: "Датчик не обнаружен",
		brand: "generic",
		brandName: "Оборудование не подключено",
		intakeChannel: "hot_folder",
		calibratedPixelSpacingMm: 0.035,
		calibratedResolution: "—",
		statusMessage: "Датчик не обнаружен",
		details: "Подключите USB-визиограф или выберите сетевую папку (Hot Folder) вендорного ПО",
		nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
	};
}

/**
 * Diagnostic ping testing communication with the physical sensor.
 * Returns honest health status without fake hardcoded simulation.
 */
export async function testSensorConnection(sensorModelId: string): Promise<SensorConnectionStatus> {
	const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
	const elapsedMs = Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0));

	if (!sensorModelId || sensorModelId === "none") {
		return {
			isReady: false,
			statusText: "Статус: Датчик не подключен",
			latencyMs: elapsedMs,
			timestampIso: new Date().toISOString(),
			calibratedPixelSpacingMm: 0.035,
			calibratedResolution: "—",
			bitDepth: 14,
			intakeChannel: "hot_folder",
			nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
		};
	}

	const sensor = UNIVERSAL_SENSOR_CATALOG.find((s) => s.id === sensorModelId);
	if (!sensor) {
		return {
			isReady: false,
			statusText: "Статус: Неизвестная модель сенсора",
			latencyMs: elapsedMs,
			timestampIso: new Date().toISOString(),
			calibratedPixelSpacingMm: 0.035,
			calibratedResolution: "—",
			bitDepth: 14,
			intakeChannel: "hot_folder",
			nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
		};
	}

	// 1. Check if device is physically active on WebUSB
	const nav = typeof navigator !== "undefined" ? (navigator as Navigator & WebUsbNavigator) : undefined;
	if (nav?.usb?.getDevices) {
		try {
			const usbDevices = await nav.usb.getDevices();
			for (const dev of usbDevices) {
				const match = lookupSensorByUsbVidPid(dev.vendorId, dev.productId);
				if (match && (match.defaultModelId === sensor.id || match.brand === sensor.brand)) {
					return {
						isReady: true,
						statusText: `Статус: Сенсор ${sensor.name} готов к экспозиции (USB)`,
						latencyMs: Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)),
						timestampIso: new Date().toISOString(),
						calibratedPixelSpacingMm: sensor.pixelSpacing,
						calibratedResolution: sensor.resolution,
						bitDepth: sensor.bitDepth,
						intakeChannel: "hot_folder",
						nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
					};
				}
			}
		} catch (usbErr) {
			logger.debug("[hardwareDetection] WebUSB test skipped", usbErr);
		}
	}

	// 2. Query hardware bridge status
	try {
		if (typeof fetch === "function") {
			const resp = await fetch(`/api/hardware/sensor-status?modelId=${encodeURIComponent(sensor.id)}`, {
				headers: { Accept: "application/json", ...denteClinicalReadHeaders() },
				signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(500) : null,
			});
			if (resp.ok) {
				const data = unwrapApiEnvelope(await resp.json());
				if (isPlainRecord(data) && Boolean(data.connected)) {
					return {
						isReady: true,
						statusText:
							typeof data.statusMessage === "string" && data.statusMessage.trim()
								? data.statusMessage
								: `Статус: Сенсор ${sensor.name} готов к экспозиции`,
						latencyMs: Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)),
						timestampIso: new Date().toISOString(),
						calibratedPixelSpacingMm: sensor.pixelSpacing,
						calibratedResolution: sensor.resolution,
						bitDepth: sensor.bitDepth,
						intakeChannel: normalizeIntakeProtocol(data.intakeChannel),
						nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
					};
				}
			} else {
				logger.debug("[hardwareDetection] Hardware status check returned non-OK status", { status: resp.status });
			}
		}
	} catch (netErr) {
		logger.debug("[hardwareDetection] Hardware status check failed", netErr);
	}

	// 3. Isolated demo showcase mode
	if (isDemoShowcaseMode()) {
		return {
			isReady: true,
			statusText: `Демо: Сенсор ${sensor.name} готов к экспозиции (Эмуляция)`,
			latencyMs: Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)),
			timestampIso: new Date().toISOString(),
			calibratedPixelSpacingMm: sensor.pixelSpacing,
			calibratedResolution: sensor.resolution,
			bitDepth: sensor.bitDepth,
			intakeChannel: "hot_folder",
			nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
		};
	}

	// 4. Honest Production State: Physical sensor hardware did not reply
	return {
		isReady: false,
		statusText: `Статус: Датчик ${sensor.name} не обнаружен (проверьте USB или Hot Folder)`,
		latencyMs: Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)),
		timestampIso: new Date().toISOString(),
		calibratedPixelSpacingMm: sensor.pixelSpacing,
		calibratedResolution: sensor.resolution,
		bitDepth: sensor.bitDepth,
		intakeChannel: "hot_folder",
		nonConflictingNotice: NON_CONFLICTING_USB_POLICY.notice,
	};
}

export const detectConnectedSensors = autoDetectConnectedSensor;

