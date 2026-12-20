import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	analyzeImagingStudyApi,
	buildImagingMutationHeaders,
	buildImagingReadHeaders,
	createImagingStudyApi,
	dataUrlToBlob,
	fetchImagingPreviewBlobApi,
	fetchStudyMeasurementsApi,
	listPatientScanSessionsApi,
	saveStudyMeasurementsApi,
	saveToothStatesBatchApi,
	uploadIntraoralScanSessionApi,
} from "../../../services/imagingApi.js";
import {
	buildPhotographyMutationHeaders,
	buildPhotographyReadHeaders,
	createPhotoBridgeSessionApi,
	fetchPatientPhotoProtocolApi,
	savePatientPhotoProtocolApi,
} from "../../../services/photographyApi.js";
import { fetchStudyMeasurementsAndSession } from "../persistence/imagingMeasurementsApi.js";
import { compressCameraFile } from "../cameraCaptureCompressor.js";
import {
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage.js";
import { DicomViewerModal } from "../DicomViewerModal.js";
import { PlanScanViewerModal, DEFAULT_PATIENT_SCANS } from "../PlanScanViewerModal.js";
import { ClinicalImageViewer } from "../ClinicalImageViewer.js";
import { DentalUniversal3DViewer } from "../DentalUniversal3DViewer.js";

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createMockLocalStorage(entries: Record<string, string>) {
	const store = new Map(Object.entries(entries));
	return {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => {
			store.set(key, value);
		},
		removeItem: (key: string) => {
			store.delete(key);
		},
		clear: () => {
			store.clear();
		},
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		get length() {
			return store.size;
		},
	};
}

function withMockedGlobals<T>(
	entries: Record<string, string>,
	fn: () => Promise<T> | T,
): Promise<T> {
	const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	resetInMemoryAuthTokens();
	clearInMemoryStorageCache();
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: createMockLocalStorage(entries),
	});
	return Promise.resolve(fn()).finally(() => {
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		if (prevStorage) {
			Object.defineProperty(globalThis, "localStorage", prevStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});
}

test("1. imagingApi & photographyApi enforce staffToken || clinicToken order and strip admin secrets", async () => {
	await withMockedGlobals(
		{
			dente_clinic_token: "clinic-token-fallback",
			dente_staff_token: "staff-token-primary",
		},
		() => {
			const imgRead = buildImagingReadHeaders({ "x-dente-admin-secret": "leak-attempt" });
			assert.equal(imgRead.Authorization, "Bearer staff-token-primary");
			assert.equal("x-dente-admin-secret" in imgRead, false);

			const photoRead = buildPhotographyReadHeaders({ "X-Dente-Admin-Secret": "leak-attempt" });
			assert.equal(photoRead.Authorization, "Bearer staff-token-primary");
			assert.equal("X-Dente-Admin-Secret" in photoRead, false);

			const imgMut = buildImagingMutationHeaders();
			assert.equal(imgMut.Authorization, "Bearer staff-token-primary");
			assert.match(imgMut["Idempotency-Key"] ?? "", UUID_V7_RE);

			const photoMut = buildPhotographyMutationHeaders();
			assert.equal(photoMut.Authorization, "Bearer staff-token-primary");
			assert.match(photoMut["Idempotency-Key"] ?? "", UUID_V7_RE);
		},
	);

	await withMockedGlobals(
		{
			dente_clinic_token: "clinic-token-only",
		},
		() => {
			assert.equal(buildImagingReadHeaders().Authorization, "Bearer clinic-token-only");
			assert.equal(buildPhotographyReadHeaders().Authorization, "Bearer clinic-token-only");
		},
	);
});

test("2. Mutations emit UUIDv7 Idempotency-Key and failed HTTP responses reject cleanly without silent []", async () => {
	const prevFetch = globalThis.fetch;
	const capturedRequests: Array<{ url: string; method: string; headers: Record<string, string> }> = [];

	await withMockedGlobals({ dente_staff_token: "staff-jwt" }, async () => {
		try {
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				const method = init?.method ?? "GET";
				const headersObj = init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers)
					? Object.fromEntries(Object.entries(init.headers as Record<string, string>))
					: {};
				capturedRequests.push({ url, method, headers: headersObj });

				if (url.includes("/fail-500")) {
					return new Response(JSON.stringify({ message: "Ошибка БД при чтении снимков" }), {
						status: 500,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ ok: true, data: { id: "st-1", token: "tok-1", expiresAt: Date.now() + 60_000, protocol: { slots: {} } } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			};

			await createImagingStudyApi({ patientId: "pat-1", title: "RVG #36" });
			await saveStudyMeasurementsApi("st-1", "36", []);
			await saveToothStatesBatchApi("pat-1", [36], "caries");
			await createPhotoBridgeSessionApi({ patientId: "pat-1" });
			await savePatientPhotoProtocolApi("pat-1", { slots: {} });

			assert.equal(capturedRequests.length, 5);
			for (const req of capturedRequests) {
				assert.equal(req.headers.Authorization, "Bearer staff-jwt");
				assert.match(req.headers["Idempotency-Key"] ?? "", UUID_V7_RE);
			}

			await assert.rejects(
				() => fetchStudyMeasurementsApi("fail-500"),
				(err: unknown) => err instanceof Error && err.message.includes("Ошибка БД при чтении снимков"),
			);
			await assert.rejects(
				() => analyzeImagingStudyApi("fail-500"),
				(err: unknown) => err instanceof Error && err.message.includes("Ошибка БД при чтении снимков"),
			);
			await assert.rejects(
				() => fetchPatientPhotoProtocolApi("fail-500"),
				(err: unknown) => err instanceof Error && err.message.includes("Ошибка БД при чтении снимков"),
			);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});
});

test("3. AbortController cancels in-flight measurement/preview fetches on patient switch", async () => {
	const prevFetch = globalThis.fetch;
	const seenSignals: AbortSignal[] = [];

	try {
		globalThis.fetch = async (_input, init) => {
			if (init?.signal) seenSignals.push(init.signal);
			if (init?.signal?.aborted) {
				throw new DOMException("The operation was aborted.", "AbortError");
			}
			return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
		};

		const controller = new AbortController();
		controller.abort();

		await assert.rejects(
			() => fetchStudyMeasurementsAndSession("study-abort", {}, controller.signal),
			(err: unknown) => err instanceof DOMException && err.name === "AbortError",
		);
		await assert.rejects(
			() => fetchImagingPreviewBlobApi("/api/imaging/studies/s1/file", { signal: controller.signal }),
			(err: unknown) => err instanceof DOMException && err.name === "AbortError",
		);
		assert.ok(seenSignals.every((s) => s.aborted));
	} finally {
		globalThis.fetch = prevFetch;
	}
});

test("4. dataUrlToBlob converts base64 URIs synchronously and compressCameraFile always revokes ObjectURL in finally", async () => {
	const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
	const blob = dataUrlToBlob(tinyPng);
	assert.equal(blob.type, "image/png");
	assert.ok(blob.size > 0);
	assert.throws(() => dataUrlToBlob("https://example.com/not-data.png"));

	const prevCreate = URL.createObjectURL;
	const prevRevoke = URL.revokeObjectURL;
	const prevImage = globalThis.Image;
	const created: string[] = [];
	const revoked: string[] = [];

	try {
		URL.createObjectURL = () => {
			const url = "blob:dente-test-leak-guard";
			created.push(url);
			return url;
		};
		URL.revokeObjectURL = (url: string) => {
			revoked.push(url);
		};
		class MockBrokenImage {
			onload: (() => void) | null = null;
			onerror: (() => void) | null = null;
			set src(_value: string) {
				setTimeout(() => this.onerror?.(), 0);
			}
		}
		Object.defineProperty(globalThis, "Image", { configurable: true, value: MockBrokenImage });

		const dummyFile = new File(["img-bytes"], "photo.png", { type: "image/png" });
		Object.defineProperty(dummyFile, "arrayBuffer", {
			configurable: true,
			value: async () => {
				throw new Error("FORCE_CANVAS_FALLBACK");
			},
		});
		await assert.rejects(() => compressCameraFile(dummyFile), /FILE_NOT_IMAGE/);
		assert.deepEqual(created, ["blob:dente-test-leak-guard"]);
		assert.deepEqual(revoked, ["blob:dente-test-leak-guard"]);
	} finally {
		URL.createObjectURL = prevCreate;
		URL.revokeObjectURL = prevRevoke;
		Object.defineProperty(globalThis, "Image", { configurable: true, value: prevImage });
	}
});

test("5. Darkroom radiology viewers render dark shells without dev-jargon or disabled primary CTAs", () => {
	const dicomHtml = renderToStaticMarkup(
		React.createElement(DicomViewerModal, {
			isOpen: true,
			onClose: () => {},
			patientId: "01950000-0000-7000-8000-000000000001",
			patientName: "Тестов И.И.",
			toothFdiCode: "36",
		}),
	);
	assert.ok(dicomHtml.includes('data-radiology-darkroom="true"'));
	assert.ok(dicomHtml.includes('data-testid="dicom-toolbox-ribbon"'));
	assert.equal(dicomHtml.includes("<50мс"), false);
	assert.equal(dicomHtml.includes("&lt;50мс"), false);
	assert.equal(dicomHtml.includes("043/у"), false);
	assert.equal(dicomHtml.includes("804н"), false);
	assert.equal(dicomHtml.includes("<select"), false);

	const planScanHtml = renderToStaticMarkup(
		React.createElement(PlanScanViewerModal, {
			scan: DEFAULT_PATIENT_SCANS[0]!,
			scans: DEFAULT_PATIENT_SCANS,
			onClose: () => {},
		}),
	);
	assert.ok(planScanHtml.includes('data-radiology-darkroom="true"'));
	assert.ok(planScanHtml.includes('data-testid="close-scan-modal-btn"'));

	const viewer2dHtml = renderToStaticMarkup(
		React.createElement(ClinicalImageViewer, {
			imageUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
			studyTitle: "Прицельный снимок зуба 36",
			toothCode: "36",
		}),
	);
	assert.ok(viewer2dHtml.includes('data-radiology-darkroom="true"'));

	const viewer3dHtml = renderToStaticMarkup(
		React.createElement(DentalUniversal3DViewer, {
			patientName: "Тестов И.И.",
			toothCode: "36",
		}),
	);
	assert.ok(viewer3dHtml.includes('data-radiology-darkroom="true"'));
	assert.equal(viewer3dHtml.includes('type="file"'), false);
});

test("6. listPatientScanSessionsApi & uploadIntraoralScanSessionApi call canonical /api/v1/scans routes strictly", async () => {
	const prevFetch = globalThis.fetch;
	const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
	const patientId = "01950000-0000-7000-8000-000000000042";
	const sessionId = "01950000-0000-7000-8000-000000000099";
	let failNext = false;

	await withMockedGlobals({ dente_staff_token: "staff-jwt-scan" }, async () => {
		const stubFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const hdrs: Record<string, string> = {};
			if (init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers) && !(init.headers instanceof Headers)) {
				for (const [k, v] of Object.entries(init.headers)) {
					if (typeof v === "string") hdrs[k] = v;
				}
			}
			calls.push({ url, method: init?.method ?? "GET", headers: hdrs });
			if (failNext) {
				return new Response(JSON.stringify({ message: "Ошибка БД" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/sessions/patient/")) {
				return new Response(
					JSON.stringify({
						success: true,
						count: 1,
						sessions: [
							{
								id: sessionId,
								patientId,
								vendor: "3shape_trios",
								files: [{ fileName: "upper.ply", role: "upper" }],
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/v1/scans/session") {
				return new Response(
					JSON.stringify({
						success: true,
						session: {
							id: sessionId,
							patientId,
							vendor: "medit",
							files: [],
						},
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
		};
		globalThis.fetch = Object.assign(stubFetch, { preconnect: prevFetch.preconnect });

		try {
			const sessions = await listPatientScanSessionsApi(patientId);
			assert.equal(sessions.length, 1);
			assert.equal(sessions[0]?.id, sessionId);
			assert.equal(sessions[0]?.files[0]?.url, `/api/v1/scans/files/${sessionId}/upper.ply`);
			assert.equal(calls[0]?.url, `/api/v1/scans/sessions/patient/${patientId}`);
			assert.equal(calls[0]?.method, "GET");
			assert.equal(calls[0]?.headers.Authorization, "Bearer staff-jwt-scan");

			const uploadedJson = await uploadIntraoralScanSessionApi({
				patientId,
				vendor: "medit",
				files: [{ name: "upper.stl", contentBase64: "AAAA" }],
			});
			assert.equal(uploadedJson.id, sessionId);
			assert.equal(calls[1]?.url, "/api/v1/scans/session");
			assert.equal(calls[1]?.method, "POST");
			assert.equal(calls[1]?.headers.Authorization, "Bearer staff-jwt-scan");
			assert.equal(calls[1]?.headers["Content-Type"], "application/json");
			assert.match(calls[1]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);

			const fd = new FormData();
			fd.append("patientId", patientId);
			const uploadedForm = await uploadIntraoralScanSessionApi(fd);
			assert.equal(uploadedForm.id, sessionId);
			assert.equal(calls[2]?.headers["Content-Type"], undefined);
			assert.match(calls[2]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);

			failNext = true;
			await assert.rejects(() => listPatientScanSessionsApi(patientId), /Ошибка БД/);
			await assert.rejects(() => uploadIntraoralScanSessionApi(fd), /Ошибка БД/);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});
});
