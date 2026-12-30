/**
 * batch78TwainQueueAndAbortErrorSsot6G.test.ts
 *
 * 6G regression & negative tests for Batch78:
 * 1. twainWiaScannerBridge skips base64 readFile for >256KB images and all DICOM files (>4MB included),
 *    while preserving inline preview for <=256KB PNGs.
 * 2. Closed/destroyed renderer window persists Watch Folder metadata (no base64) in bounded userData queue
 *    with FIFO overflow cap (128) and SHA-256 deduplication, then drains cleanly via IPC bridge.
 * 3. setupAutoHardwareWatchers returns [] without optIn/configuredFolders (no implicit mkdirSync).
 * 4. isAbortError SSOT matches DOMException, Error(AbortError/CanceledError), plain { name }, aborted signal,
 *    rejects TypeError/normal errors/primitives, and pediatricApi re-export === SSOT.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { isAbortError } from "../../../lib/abortError.js";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import type {
	DesktopDicomFileEvent,
	DesktopHardwareFileEvent,
	DesktopNativeApi,
} from "../../../native/desktop/types.js";
import { isAbortError as pediatricIsAbortError } from "../../pediatric/pediatricApi.js";
import { attachDesktopHardwareWatchBridge } from "../desktopHardwareWatchBridge.js";

const require = createRequire(import.meta.url);
const twainBridge = require("../../../../../../electron/src/twainWiaScannerBridge.cjs") as {
	MAX_INLINE_PREVIEW_BYTES: number;
	MAX_PENDING_WATCH_EVENTS: number;
	PENDING_WATCH_EVENTS_FILENAME: string;
	clearPendingWatchEventsForTest: () => void;
	drainPendingWatchEvents: (opts?: { userDataDir?: string; maxItems?: number }) => {
		events: DesktopHardwareFileEvent[];
		remaining: number;
		droppedOverflow: number;
	};
	enqueuePendingWatchEvent: (
		payload: Record<string, unknown>,
		opts?: { userDataDir?: string },
	) => {
		queued: boolean;
		duplicate?: boolean;
		queueSize: number;
		droppedOverflow: number;
	};
	setupAutoHardwareWatchers: (
		win: unknown,
		getMainWindow: () => unknown,
		options?: Record<string, unknown>,
	) => unknown[];
	setupDicomFolderWatch: (
		folderPath: string,
		callbackId: string,
		getMainWindow: () => unknown,
		options?: Record<string, unknown>,
	) => { success: boolean; error?: string };
	unwatchDicomFolder: (folderPath: string) => { success: boolean };
	closeAllWatchers: () => void;
};

const tempDirs: string[] = [];
function makeTmpDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

const originalWindow = globalThis.window;

afterEach(() => {
	twainBridge.closeAllWatchers();
	twainBridge.clearPendingWatchEventsForTest();
	if (originalWindow) {
		globalThis.window = originalWindow;
	} else {
		// @ts-expect-error test cleanup
		delete globalThis.window;
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

function installReadFileSpy(): { calls: string[]; restore: () => void } {
	const calls: string[] = [];
	const original = fs.promises.readFile;
	fs.promises.readFile = (async (target: fs.PathLike, ...args: unknown[]) => {
		calls.push(String(target));
		return await Reflect.apply(original, fs.promises, [target, ...args]);
	}) as typeof fs.promises.readFile;
	return {
		calls,
		restore: () => {
			fs.promises.readFile = original;
		},
	};
}

describe("Batch78: TWAIN no-base64 >256KB/DICOM, bounded pending queue & drain, isAbortError SSOT", () => {
	it("1. skips fs.promises.readFile base64 for >4MB PNG and any DICOM, preserves <=256KB PNG preview, and queues events when window is closed", async () => {
		const root = makeTmpDir("dente-b78-twain-");
		const watchDir = path.join(root, "watch");
		const userDataDir = path.join(root, "user-data");
		fs.mkdirSync(watchDir, { recursive: true });
		fs.mkdirSync(userDataDir, { recursive: true });

		const readSpy = installReadFileSpy();

		const detected: DesktopHardwareFileEvent[] = [];
		const watchRes = twainBridge.setupDicomFolderWatch(
			watchDir,
			"cb-b78",
			() => null,
			{
				userDataDir,
				stabilityIntervalMs: 30,
				requiredStablePasses: 2,
				maxAttempts: 10,
				onDetected: (ev: DesktopHardwareFileEvent) => detected.push(ev),
			},
		);
		assert.equal(watchRes.success, true);

		try {
			// A) >4MB PNG must NEVER trigger readFile base64
			const largePngPath = path.join(watchDir, "photo_large.png");
			fs.writeFileSync(largePngPath, Buffer.alloc(4 * 1024 * 1024 + 512, 0x50));
			// B) Small DICOM must also skip readFile base64
			const smallDcmPath = path.join(watchDir, "tooth_16_small.dcm");
			fs.writeFileSync(smallDcmPath, Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM"), Buffer.alloc(512, 0x11)]));
			// C) Tiny PNG (<=256KB) keeps inline preview for renderer contract compatibility
			const smallPngPath = path.join(watchDir, "thumb_small.png");
			fs.writeFileSync(smallPngPath, Buffer.alloc(1024, 0x77));

			const deadline = Date.now() + 2500;
			while (detected.length < 3 && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 40));
			}
			assert.equal(detected.length, 3, `Expected 3 detected files, got ${detected.length}`);

			const byName = new Map(detected.map((ev) => [ev.fileName, ev]));
			const largePngEv = byName.get("photo_large.png");
			const smallDcmEv = byName.get("tooth_16_small.dcm");
			const smallPngEv = byName.get("thumb_small.png");

			assert.equal(largePngEv?.thumbnailDataUri, null);
			assert.equal(largePngEv?.hasRawData, false);
			assert.equal(largePngEv?.previewStatus, "requires_streaming_decode");

			assert.equal(smallDcmEv?.thumbnailDataUri, null);
			assert.equal(smallDcmEv?.hasRawData, false);
			assert.equal(smallDcmEv?.previewStatus, "requires_streaming_decode");

			assert.ok(smallPngEv?.thumbnailDataUri?.startsWith("data:image/png;base64,"));
			assert.equal(smallPngEv?.hasRawData, true);
			assert.equal(smallPngEv?.previewStatus, "ready");

			assert.equal(readSpy.calls.includes(largePngPath), false, "readFile must NOT run for >4MB PNG");
			assert.equal(readSpy.calls.includes(smallDcmPath), false, "readFile must NOT run for DICOM");
			assert.equal(readSpy.calls.includes(smallPngPath), true, "readFile preserved for <=256KB PNG preview");

			// Queue file on userData must contain all 3 events with ZERO inline base64
			const tmpQueueJson = path.join(userDataDir, twainBridge.PENDING_WATCH_EVENTS_FILENAME);
			assert.equal(fs.existsSync(tmpQueueJson), true);
			const parsedQueue = JSON.parse(fs.readFileSync(tmpQueueJson, "utf8")) as {
				items: Array<Record<string, unknown>>;
			};
			assert.equal(parsedQueue.items.length, 3);
			for (const entry of parsedQueue.items) {
				assert.equal(entry.thumbnailDataUri, null);
				assert.equal(entry.hasRawData, false);
				for (const val of Object.values(entry)) {
					assert.equal(
						typeof val === "string" && val.startsWith("data:image/"),
						false,
						"Pending queue must NEVER persist base64 payloads",
					);
				}
			}

			const drained = twainBridge.drainPendingWatchEvents({ userDataDir });
			assert.equal(drained.events.length, 3);
			assert.equal(drained.remaining, 0);
			assert.equal(drained.droppedOverflow, 0);
			const drainedSmallPng = drained.events.find((e) => e.fileName === "thumb_small.png");
			assert.equal(drainedSmallPng?.thumbnailDataUri, null);
			assert.equal(drainedSmallPng?.previewStatus, "preview_on_disk");

			// Second drain must be empty
			const drainedAgain = twainBridge.drainPendingWatchEvents({ userDataDir });
			assert.deepEqual(drainedAgain, { events: [], remaining: 0, droppedOverflow: 0 });
		} finally {
			readSpy.restore();
			twainBridge.unwatchDicomFolder(watchDir);
		}
	});

	it("2. enforces bounded FIFO cap (128), SHA-256 deduplication, and drains queued events into clinicEventBus on bridge attach", async () => {
		const userDataDir = makeTmpDir("dente-b78-queue-cap-");

		// Enqueue 132 distinct events + 1 duplicate of the last
		for (let i = 0; i < 132; i += 1) {
			const sha = crypto.createHash("sha256").update(`event-${i}`).digest("hex");
			const res = twainBridge.enqueuePendingWatchEvent(
				{
					filePath: `C:\\Scans\\scan_${i}.dcm`,
					fileName: `scan_${i}.dcm`,
					fileSize: 1000 + i,
					sha256: sha,
					modality: "IO",
					detectedAt: `2026-12-30T00:00:${String(i % 60).padStart(2, "0")}.000Z`,
					thumbnailDataUri: "data:image/png;base64,AAAA",
				},
				{ userDataDir },
			);
			assert.equal(res.queued, true);
		}
		const dupSha = crypto.createHash("sha256").update("event-131").digest("hex");
		const dupRes = twainBridge.enqueuePendingWatchEvent(
			{
				filePath: "C:\\Scans\\scan_131_dup.dcm",
				fileName: "scan_131_dup.dcm",
				fileSize: 1131,
				sha256: dupSha,
			},
			{ userDataDir },
		);
		assert.equal(dupRes.queued, false);
		assert.equal(dupRes.duplicate, true);

		const partialDrain = twainBridge.drainPendingWatchEvents({ userDataDir, maxItems: 128 });
		assert.equal(partialDrain.events.length, twainBridge.MAX_PENDING_WATCH_EVENTS);
		assert.equal(partialDrain.remaining, 0);
		assert.equal(partialDrain.droppedOverflow, 4);
		assert.equal(partialDrain.events[0]?.fileName, "scan_4.dcm");
		assert.equal(partialDrain.events[127]?.fileName, "scan_131.dcm");

		// Re-queue 1 valid + 1 hostile executable event and verify bridge drains safely
		twainBridge.enqueuePendingWatchEvent(
			{
				filePath: "C:\\Scans\\recovered_36.dcm",
				fileName: "recovered_36.dcm",
				fileSize: 2048,
				sha256: "d".repeat(64),
				toothCode: "36",
				modality: "IO",
			},
			{ userDataDir },
		);
		twainBridge.enqueuePendingWatchEvent(
			{
				filePath: "C:\\Scans\\dropper.exe",
				fileName: "dropper.exe",
				fileSize: 100,
				sha256: "e".repeat(64),
			},
			{ userDataDir },
		);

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
			drainPendingWatchEvents: async (params) =>
				twainBridge.drainPendingWatchEvents({ userDataDir, ...params }),
			onDicomFileDetected: (_cb: (ev: DesktopDicomFileEvent) => void) => () => {},
			onHardwareFileDetected: (_cb: (ev: DesktopHardwareFileEvent) => void) => () => {},
		};
		// @ts-expect-error mock window
		globalThis.window = { denteDesktopNative: api };

		const received: unknown[] = [];
		const rejected: string[] = [];
		const unsub = onClinicEvent("radiology:xray-updated", (payload) => received.push(payload));
		const detach = attachDesktopHardwareWatchBridge({
			onRejected: (rej) => rejected.push(rej.code),
		});
		try {
			await new Promise((r) => setTimeout(r, 30));
			assert.equal(received.length, 1);
			assert.deepEqual(rejected, ["EXECUTABLE_BLOCKED"]);
		} finally {
			detach();
			unsub();
		}

		// setupAutoHardwareWatchers without optIn or configuredFolders must stay completely passive
		assert.deepEqual(twainBridge.setupAutoHardwareWatchers(null, () => null), []);
	});

	it("3. isAbortError SSOT covers DOMException, Error, plain object, aborted signal, rejects TypeError/normal errors, and matches pediatricApi re-export", () => {
		assert.equal(pediatricIsAbortError, isAbortError);

		if (typeof DOMException !== "undefined") {
			assert.equal(isAbortError(new DOMException("aborted", "AbortError")), true);
			assert.equal(isAbortError(new DOMException("other", "SyntaxError")), false);
		}
		const errAbort = new Error("Request aborted");
		errAbort.name = "AbortError";
		assert.equal(isAbortError(errAbort), true);

		const errCanceled = new Error("Canceled");
		errCanceled.name = "CanceledError";
		assert.equal(isAbortError(errCanceled), true);

		assert.equal(isAbortError({ name: "AbortError" }), true);
		assert.equal(isAbortError({ name: "CanceledError" }), true);

		const ctrl = new AbortController();
		ctrl.abort();
		assert.equal(isAbortError(new TypeError("Failed to fetch"), ctrl.signal), true);

		assert.equal(isAbortError(new TypeError("Failed to fetch")), false);
		assert.equal(isAbortError(new Error("boom")), false);
		assert.equal(isAbortError({ name: "TimeoutError" }), false);
		assert.equal(isAbortError("AbortError"), false);
		assert.equal(isAbortError(null), false);
		assert.equal(isAbortError(undefined), false);
	});
});
