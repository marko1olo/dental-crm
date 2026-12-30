import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import {
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY,
	generateUuidV7 as sharedGenerateUuidV7,
	isUuidV7,
} from "@dental/shared";
import { generateRecordId } from "../components/dicom/offlineSync/types.js";
import { printBlankMedicalContract } from "../components/documents/paidContract/blankPrintActions.js";
import { buildOneCExportParams } from "../components/finance/one-c/buildOneCExportParams.js";
import { useOneCExportModalState } from "../components/finance/one-c/useOneCExportModalState.js";
import { OneCExportButton } from "../components/finance/OneCExportButton.js";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import { uploadImagingScanChunked } from "../components/imaging/upload/chunkedImagingUpload.js";
import { syncPatientFieldRequirementsToServer } from "../components/patients/patientFieldRequirementsConfig.js";
import { usePresentationState } from "../components/photography/presentation/usePresentationState.js";
import { CbctNerveWorkerBridge } from "../components/radiology/cbctNerveWorkerBridge.js";
import { createEmptyCbctVolume } from "../components/radiology/cbctMprMath.js";
import {
	closeCbctSyncChannel,
	publishCbctSyncEvent,
} from "../components/radiology/mpr/cbctStudioSyncChannel.js";
import { addReportSnapshot } from "../components/radiology/mpr/exports/cbctReportSnapshots.js";
import { FALLBACK_DICOM_BASE64_PNG } from "../components/radiology/cbctExportEngine.js";
import { generateUuidV7 as warrantyGenerateUuidV7 } from "../components/warranty/warrantyIdUtils.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import {
	clearInMemoryStorageCache,
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner.js";

function readHeader(headers: HeadersInit | undefined, name: string): string {
	if (!headers) return "";
	const lower = name.toLowerCase();
	if (headers instanceof Headers) return headers.get(name) ?? headers.get(lower) ?? "";
	if (Array.isArray(headers)) {
		for (const [k, v] of headers) {
			if (k.toLowerCase() === lower) return v;
		}
		return "";
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === lower) return String(v);
	}
	return "";
}

function readRequestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

function withRandomUuidRemoved<T>(fn: () => T): T {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
	const originalCrypto = globalThis.crypto;
	const stubCrypto = {
		getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto),
	};
	Object.defineProperty(globalThis, "crypto", {
		configurable: true,
		value: stubCrypto,
	});
	try {
		return fn();
	} finally {
		if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
	}
}

async function withRandomUuidRemovedAsync<T>(fn: () => Promise<T>): Promise<T> {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
	const originalCrypto = globalThis.crypto;
	const stubCrypto = {
		getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto),
		subtle: originalCrypto.subtle,
	};
	Object.defineProperty(globalThis, "crypto", {
		configurable: true,
		value: stubCrypto,
	});
	try {
		return await fn();
	} finally {
		if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
	}
}

describe("Batch154: 1C export honesty, server-first field requirements sync, blank contract & UUIDv7 SSOT", () => {
	it("1. buildOneCExportParams omits phantom clinic name and emits RFC 9562 UUIDv7 exportId without randomUUID", () => {
		const params = withRandomUuidRemoved(() =>
			buildOneCExportParams({
				actNumber: "154-01",
				docDate: "2026-10-15",
				docType: "act",
				clinicName: "   ",
				clinicInn: "",
				clinicKpp: "",
				patientId: "pat-154",
				patientName: "Тестовый Пациент",
				items: [{ name: "Осмотр", priceRub: 1500, quantity: 1 }],
				calculatedTotalRub: 1500,
				customDoctorName: "Врач",
			}),
		);

		assert.equal(params.clinic.name, "");
		assert.equal(params.clinic.fullName, null);
		assert.equal(isUuidV7(params.exportId), true, `Expected UUIDv7 exportId, got ${params.exportId}`);
		assert.equal(params.exportId.startsWith("00000000-0000-4000-8000-"), false);

		const explicit = buildOneCExportParams({
			actNumber: "154-02",
			docDate: "2026-10-15",
			docType: "invoice",
			exportId: "01950000-0000-7000-8000-000000000154",
			clinicName: "  Клиника Север  ",
			clinicInn: "7701234567",
			clinicKpp: "770101001",
			patientId: "pat-154",
			patientName: "Тестовый Пациент",
			items: [{ name: "Осмотр", priceRub: 1500, quantity: 1 }],
			calculatedTotalRub: 1500,
			customDoctorName: "Врач",
		});
		assert.equal(explicit.exportId, "01950000-0000-7000-8000-000000000154");
		assert.equal(explicit.clinic.name, "Клиника Север");
		assert.equal(explicit.clinic.fullName, "Клиника Север");
	});

	it("2. OneCExportButton & useOneCExportModalState refuse empty clinicName with Russian warning instead of phantom name", async () => {
		const toasts: ToastEventDetail[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});
		let blobCreated = false;
		const prevCreateObjectURL = URL.createObjectURL;
		URL.createObjectURL = (() => {
			blobCreated = true;
			return "blob:unexpected";
		}) as typeof URL.createObjectURL;

		const btnRunner = createComponentRunner(() =>
			React.createElement(OneCExportButton, {
				actNumber: "154-EMPTY",
				documentDate: "2026-10-15",
				clinicName: "  ",
				patientId: "pat-154",
				patientName: "Тестовый Пациент",
				items: [{ name: "Осмотр", priceRub: 1500, quantity: 1 }],
				totalRub: 1500,
			}),
		);

		const hookRunner = createHookRunner(() =>
			useOneCExportModalState({
				isOpen: true,
				items: [{ name: "Осмотр", priceRub: 1500, quantity: 1 }],
				patientId: "pat-154",
				patientName: "Тестовый Пациент",
				patientPhone: "",
				patientAddress: "",
				clinicName: "",
				clinicInn: "",
				clinicKpp: "",
				contractNumber: "",
				initialDoctorName: "Врач",
			}),
		);

		try {
			btnRunner.render({});
			const btn = btnRunner.findByTestId("1c-export-xml-button");
			assert.ok(btn);
			await btnRunner.click(btn);
			assert.equal(blobCreated, false, "Empty clinicName must not trigger XML download");
			assert.equal(toasts[toasts.length - 1]?.type, "warning");
			assert.ok(toasts[toasts.length - 1]?.text.includes("название клиники"));

			const modalState = hookRunner.render({});
			assert.ok(modalState.generatedXml.includes("Укажите название клиники"));
			assert.equal(modalState.generatedXml.includes("Стоматологическая клиника"), false);

			const toastCountBefore = toasts.length;
			modalState.handleDownloadXml();
			assert.equal(toasts.length, toastCountBefore + 1);
			assert.equal(toasts[toasts.length - 1]?.type, "warning");
			assert.ok(toasts[toasts.length - 1]?.text.includes("название клиники"));
		} finally {
			btnRunner.unmount();
			hookRunner.unmount();
			unsub();
			URL.createObjectURL = prevCreateObjectURL;
		}
	});

	it("3. syncPatientFieldRequirementsToServer persists localStorage ONLY after 200 OK and rethrows on 503", async () => {
		clearInMemoryStorageCache();
		const initial = { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS, requireSnils: false };
		safeLocalStorageSetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY, JSON.stringify(initial));

		const draft = { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS, requireSnils: true };
		const serverNormalized = { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS, requireSnils: true, requireBirthDate: true };
		const sentKeys: string[] = [];
		let mode: "fail503" | "ok200" = "fail503";

		const prevFetch = globalThis.fetch;
		globalThis.fetch = async (_input, init) => {
			sentKeys.push(readHeader(init?.headers, "Idempotency-Key"));
			if (mode === "fail503") {
				return new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ data: { requirements: serverNormalized } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		try {
			await assert.rejects(() => syncPatientFieldRequirementsToServer(draft));
			assert.equal(sentKeys.length, 1);
			assert.equal(isUuidV7(sentKeys[0] ?? ""), true);
			assert.equal(
				safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY),
				JSON.stringify(initial),
				"Failed sync must NOT mutate localStorage cache",
			);

			mode = "ok200";
			const saved = await syncPatientFieldRequirementsToServer(draft);
			assert.equal(sentKeys.length, 2);
			assert.equal(isUuidV7(sentKeys[1] ?? ""), true);
			assert.deepEqual(saved, serverNormalized);
			assert.equal(
				safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY),
				JSON.stringify(serverNormalized),
				"Successful sync must cache server-validated payload",
			);
		} finally {
			globalThis.fetch = prevFetch;
			clearInMemoryStorageCache();
		}
	});

	it("4. printBlankMedicalContract sends blank line placeholder instead of Date.now suffix when contractNumber is absent", async () => {
		const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const prevFetch = globalThis.fetch;
		const capturedContractNumbers: string[] = [];

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				open: () => ({ focus: () => {} }),
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
		globalThis.fetch = async (input, init) => {
			if (readRequestUrl(input).includes("/api/documents") && typeof init?.body === "string") {
				const parsed: { payload?: { paidMedicalServicesContract?: { contractNumber?: string } } } = JSON.parse(init.body);
				const num = parsed.payload?.paidMedicalServicesContract?.contractNumber;
				if (typeof num === "string") capturedContractNumbers.push(num);
				return new Response(JSON.stringify({ id: "01950000-0000-7000-8000-000000000777" }), {
					status: 201,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({}), { status: 200 });
		};

		try {
			await printBlankMedicalContract({
				id: "01950000-0000-7000-8000-000000000001",
				fullName: "Тестовый Пациент",
			});
			await printBlankMedicalContract(
				{ id: "01950000-0000-7000-8000-000000000001", fullName: "Тестовый Пациент" },
				{ contractNumber: "42/2026" },
			);

			assert.equal(capturedContractNumbers.length, 2);
			assert.equal(capturedContractNumbers[0], "БЛАНК-________");
			assert.equal(/^БЛАНК-\d{6}$/.test(capturedContractNumbers[0] ?? ""), false);
			assert.equal(capturedContractNumbers[1], "42/2026");
		} finally {
			if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
			else Reflect.deleteProperty(globalThis, "window");
			globalThis.fetch = prevFetch;
		}
	});

	it("5. warrantyIdUtils re-exports SSOT @dental/shared generateUuidV7 and emits monotonic unique IDs", () => {
		assert.equal(warrantyGenerateUuidV7, sharedGenerateUuidV7);
		const ids = Array.from({ length: 16 }, () => warrantyGenerateUuidV7(1760000000000));
		assert.equal(new Set(ids).size, 16);
		for (const id of ids) {
			assert.equal(isUuidV7(id), true);
		}
	});

	it("6. generateRecordId & uploadImagingScanChunked emit valid UUIDv7 even without crypto.randomUUID (LAN HTTP)", async () => {
		const recordIds = withRandomUuidRemoved(() => [generateRecordId(), generateRecordId()]);
		assert.equal(isUuidV7(recordIds[0] ?? ""), true);
		assert.equal(isUuidV7(recordIds[1] ?? ""), true);
		assert.notEqual(recordIds[0], recordIds[1]);

		const sentKeys: string[] = [];
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async (input, init) => {
			const url = readRequestUrl(input);
			const key = readHeader(init?.headers, "Idempotency-Key");
			if (key) sentKeys.push(key);
			if (url.includes("/init")) {
				return new Response(
					JSON.stringify({ uploadId: "01950000-0000-7000-8000-000000000900", uploadedChunks: [] }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/complete")) {
				return new Response(
					JSON.stringify({ id: "01950000-0000-7000-8000-000000000901", title: "CBCT" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		try {
			const file = new File([new Uint8Array([1, 2, 3, 4])], "test.dcm", { type: "application/dicom" });
			const res = await withRandomUuidRemovedAsync(() =>
				uploadImagingScanChunked({
					file,
					patientId: "01950000-0000-7000-8000-000000000010",
					kind: "cbct",
					title: "Test CBCT",
				}),
			);
			assert.equal(res.success, true);
			assert.equal(sentKeys.length, 3, "init, chunk upload, and complete must each send Idempotency-Key");
			for (const key of sentKeys) {
				assert.equal(isUuidV7(key), true, `Expected UUIDv7 Idempotency-Key, got ${key}`);
			}
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("7. CBCT worker bridge, sync channel, report snapshots & presentation hook use UUIDv7 IDs", async () => {
		const postedRequestIds: string[] = [];
		const workerStub = {
			onmessage: null as ((ev: MessageEvent) => void) | null,
			onerror: null as ((ev: ErrorEvent) => void) | null,
			postMessage(payload: { requestId: string }) {
				postedRequestIds.push(payload.requestId);
				queueMicrotask(() => {
					workerStub.onmessage?.({
						data: { type: "error", requestId: payload.requestId, error: "synthetic stop" },
					} as MessageEvent);
				});
			},
			terminate() {},
		};
		const bridge = new CbctNerveWorkerBridge({
			workerFactory: () => workerStub as Worker,
			timeoutMs: 1000,
		});
		const vol = createEmptyCbctVolume(4, 4, 4, 0.5);
		await assert.rejects(
			() => bridge.traceNerveAsync(vol, { x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }),
			/synthetic stop/,
		);
		bridge.terminate();
		assert.equal(postedRequestIds.length, 1);
		assert.ok(postedRequestIds[0]?.startsWith("nerve_req_"));
		assert.equal(isUuidV7(postedRequestIds[0]?.slice("nerve_req_".length) ?? ""), true);

		const syncMsg = publishCbctSyncEvent("STUDIO_OPENED", { ok: true });
		closeCbctSyncChannel();
		assert.ok(syncMsg.id.startsWith("cbct_sync_"));
		assert.equal(isUuidV7(syncMsg.id.slice("cbct_sync_".length)), true);

		const capturedAtIso = "2026-10-15T12:00:00.000Z";
		const snap = addReportSnapshot([], {
			viewport: "axial",
			dataUrl: FALLBACK_DICOM_BASE64_PNG,
			capturedAtIso,
		});
		assert.equal(snap.ok, true);
		const shotId = snap.added?.id ?? "";
		const expectedPrefix = `shot-${Date.parse(capturedAtIso)}-1-`;
		assert.ok(shotId.startsWith(expectedPrefix), `Expected prefix ${expectedPrefix}, got ${shotId}`);
		assert.equal(isUuidV7(shotId.slice(expectedPrefix.length)), true);

		const postedPresentationMsgs: Array<{ senderId?: string }> = [];
		const prevBC = globalThis.BroadcastChannel;
		const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
		class FakeBroadcastChannel {
			name: string;
			constructor(name: string) {
				this.name = name;
			}
			addEventListener() {}
			postMessage(msg: { senderId?: string }) {
				postedPresentationMsgs.push(msg);
			}
			close() {}
		}
		Object.defineProperty(globalThis, "BroadcastChannel", {
			configurable: true,
			value: FakeBroadcastChannel,
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: { getItem: () => null, setItem: () => {} },
		});
		const runner = createHookRunner(() =>
			usePresentationState({ initialClinicName: "Клиника Тест" }),
		);
		try {
			runner.render({});
			await runner.flushAll();
			assert.ok(postedPresentationMsgs.length >= 1);
			const senderId = postedPresentationMsgs[0]?.senderId ?? "";
			assert.ok(senderId.startsWith("disp-"), `Expected disp- prefix, got ${senderId}`);
			assert.equal(isUuidV7(senderId.slice("disp-".length)), true);
		} finally {
			runner.unmount();
			Object.defineProperty(globalThis, "BroadcastChannel", {
				configurable: true,
				value: prevBC,
			});
			if (prevSessionStorage) Object.defineProperty(globalThis, "sessionStorage", prevSessionStorage);
			else Reflect.deleteProperty(globalThis, "sessionStorage");
		}
	});
});
