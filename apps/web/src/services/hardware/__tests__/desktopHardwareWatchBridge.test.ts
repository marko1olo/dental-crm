/**
 * desktopHardwareWatchBridge.test.ts — 6G unit tests for Electron Watch Folder <-> clinicEventBus bridge.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import type {
	DesktopDicomFileEvent,
	DesktopHardwareFileEvent,
	DesktopNativeApi,
} from "../../../native/desktop/types.js";
import {
	attachDesktopHardwareWatchBridge,
	type DesktopWatchBridgeEvent,
	type DesktopWatchRejection,
	validateDesktopWatchEvent,
} from "../desktopHardwareWatchBridge.js";

function createMockDesktopWindow() {
	const dicomListeners = new Set<(ev: DesktopDicomFileEvent) => void>();
	const hardwareListeners = new Set<(ev: DesktopHardwareFileEvent) => void>();

	const api: DesktopNativeApi = {
		isDesktop: true,
		platform: "win32",
		version: "0.1.0",
		listSerialPorts: async () => [],
		listTwainDevices: async () => [],
		acquireTwainImage: async () => ({ success: true }),
		printFiscalReceiptTcp: async () => ({ success: true }),
		watchLocalDicomFolder: async () => ({ success: true }),
		unwatchLocalDicomFolder: async () => ({ success: true }),
		onDicomFileDetected: (cb) => {
			dicomListeners.add(cb);
			return () => {
				dicomListeners.delete(cb);
			};
		},
		onHardwareFileDetected: (cb) => {
			hardwareListeners.add(cb);
			return () => {
				hardwareListeners.delete(cb);
			};
		},
	};

	return {
		api,
		dicomListeners,
		hardwareListeners,
		emitDicom(ev: DesktopDicomFileEvent) {
			for (const cb of dicomListeners) cb(ev);
		},
		emitHardware(ev: DesktopHardwareFileEvent) {
			for (const cb of hardwareListeners) cb(ev);
		},
	};
}

describe("desktopHardwareWatchBridge (08P / 08N)", () => {
	const originalWindow = globalThis.window;

	afterEach(() => {
		if (originalWindow) {
			globalThis.window = originalWindow;
		} else {
			// @ts-expect-error test cleanup
			delete globalThis.window;
		}
	});

	it("forwards validated DICOM and photo events, deduplicates paired channel deliveries by SHA-256, and cleans up listeners", () => {
		const mock = createMockDesktopWindow();
		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mock.api };

		const xrayEvents: unknown[] = [];
		const photoEvents: unknown[] = [];
		const callbackEvents: DesktopWatchBridgeEvent[] = [];
		const rejections: DesktopWatchRejection[] = [];

		const unsubXray = onClinicEvent("radiology:xray-updated", (payload) => xrayEvents.push(payload));
		const unsubPhoto = onClinicEvent("odontogram:photo-captured", (payload) => photoEvents.push(payload));
		const detach = attachDesktopHardwareWatchBridge({
			onFileDetected: (ev) => callbackEvents.push(ev),
			onRejected: (rej) => rejections.push(rej),
		});

		try {
			assert.equal(mock.dicomListeners.size, 1);
			assert.equal(mock.hardwareListeners.size, 1);

			const sharedSha = "a".repeat(64);
			const dicomPayload: DesktopDicomFileEvent = {
				callbackId: "auto-watch-vatech",
				filePath: "C:\\ClinicScans\\patient_16.dcm",
				fileName: "patient_16.dcm",
				fileSize: 2048,
				sha256: sharedSha,
				toothCode: "16",
				vendor: "vatech",
				modality: "IO",
				detectedAt: "2026-12-27T12:00:00.000Z",
				previewStatus: "raw_dicom_buffer",
				hasRawData: true,
			};

			// Both channels fire for the same file (exact Electron twainWiaScannerBridge behavior)
			mock.emitDicom(dicomPayload);
			mock.emitHardware({
				...dicomPayload,
				fileCategory: "dicom",
			});

			assert.equal(xrayEvents.length, 1, "Paired dicom+hardware deliveries must emit once");
			assert.equal(photoEvents.length, 0);
			assert.equal(callbackEvents.length, 1);
			assert.equal(callbackEvents[0]?.targetBusEvent, "radiology:xray-updated");
			assert.equal(rejections.length, 0);

			// Photo protocol delivery routes to odontogram:photo-captured
			mock.emitHardware({
				filePath: "C:\\ClinicPhotos\\02_portrait_smile.jpg",
				fileName: "02_portrait_smile.jpg",
				fileSize: 4096,
				sha256: "b".repeat(64),
				modality: "PHOTO",
				fileCategory: "photo",
				photoProtocolSlot: {
					index: 2,
					id: "extraoral_portrait_smile",
					titleRu: "Портрет с улыбкой (анфас)",
					category: "extraoral",
				},
				detectedAt: "2026-12-27T12:01:00.000Z",
			});

			assert.equal(photoEvents.length, 1);
			assert.equal(xrayEvents.length, 1);

			// Detach is idempotent and releases both preload listeners with zero leaks
			detach();
			detach();
			assert.equal(mock.dicomListeners.size, 0);
			assert.equal(mock.hardwareListeners.size, 0);

			// Subsequent emits after detach must be ignored
			mock.emitDicom({
				...dicomPayload,
				sha256: "c".repeat(64),
			});
			assert.equal(xrayEvents.length, 1);
			assert.equal(callbackEvents.length, 2);
		} finally {
			detach();
			unsubXray();
			unsubPhoto();
		}
	});

	it("rejects executables, path traversal (..), URL-encoded traversal, UNC paths, null bytes, and malformed payloads", () => {
		const mock = createMockDesktopWindow();
		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: mock.api };

		const xrayEvents: unknown[] = [];
		const rejections: DesktopWatchRejection[] = [];
		const unsubXray = onClinicEvent("radiology:xray-updated", (payload) => xrayEvents.push(payload));
		const detach = attachDesktopHardwareWatchBridge({
			onRejected: (rej) => rejections.push(rej),
		});

		try {
			const badCases: Array<DesktopHardwareFileEvent> = [
				{
					filePath: "C:\\ClinicScans\\viewer.exe",
					fileName: "viewer.exe",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\drop.bat ",
					fileName: "drop.bat ",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\autorun.inf",
					fileName: "autorun.inf",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\..\\Windows\\secret.dcm",
					fileName: "secret.dcm",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\safe.dcm",
					fileName: "../../evil.dcm",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\%2e%2e\\evil.dcm",
					fileName: "evil.dcm",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "\\\\attacker-smb\\share\\ct.dcm",
					fileName: "ct.dcm",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\null\0.dcm",
					fileName: "null.dcm",
					fileSize: 100,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
				{
					filePath: "C:\\ClinicScans\\neg.dcm",
					fileName: "neg.dcm",
					fileSize: -5,
					detectedAt: "2026-12-27T12:00:00.000Z",
				},
			];

			for (const bad of badCases) {
				mock.emitHardware(bad);
			}
			assert.equal(xrayEvents.length, 0);
			assert.equal(rejections.length, badCases.length);
			assert.equal(rejections[0]?.code, "EXECUTABLE_BLOCKED");
			assert.equal(rejections[1]?.code, "EXECUTABLE_BLOCKED");
			assert.equal(rejections[2]?.code, "EXECUTABLE_BLOCKED");
			assert.equal(rejections[3]?.code, "PATH_TRAVERSAL_REJECTED");
			assert.equal(rejections[4]?.code, "PATH_TRAVERSAL_REJECTED");
			assert.equal(rejections[5]?.code, "PATH_TRAVERSAL_REJECTED");
			assert.equal(rejections[6]?.code, "UNC_PATH_REJECTED");
			assert.equal(rejections[7]?.code, "PATH_TRAVERSAL_REJECTED");
			assert.equal(rejections[8]?.code, "INVALID_PAYLOAD");

			const nullVerdict = validateDesktopWatchEvent(null, "dicom");
			assert.equal(nullVerdict.ok, false);
		} finally {
			detach();
			unsubXray();
		}
	});

	it("returns a safe no-op unsubscribe and honest DESKTOP_REQUIRED verdicts outside Electron", async () => {
		// @ts-expect-error pure browser mode
		delete globalThis.window;
		const {
			startDesktopAutoHardwareWatchers,
			stopDesktopAutoHardwareWatchers,
		} = await import("../../../native/desktop/twainAndDicomBridge.js");

		const detected: DesktopWatchBridgeEvent[] = [];
		const rejected: DesktopWatchRejection[] = [];
		const detach = attachDesktopHardwareWatchBridge({
			onFileDetected: (ev) => detected.push(ev),
			onRejected: (rej) => rejected.push(rej),
		});
		detach();
		detach();
		assert.deepEqual(detected, []);
		assert.deepEqual(rejected, []);

		const startRes = await startDesktopAutoHardwareWatchers({
			optIn: true,
			folders: ["C:\\ClinicScans"],
		});
		assert.equal(startRes.success, false);
		assert.equal(startRes.attached.length, 0);
		assert.equal(startRes.rejected[0]?.code, "DESKTOP_REQUIRED");

		const stopRes = await stopDesktopAutoHardwareWatchers();
		assert.deepEqual(stopRes, { success: false, activeFolders: [] });
	});
});
