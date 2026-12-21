/**
 * deadRoutesApiClientsBatch4.test.ts — Honest 6G contract tests for 13 newly wired GET *Api.ts clients:
 * 1.  fetchScheduleWorkplacesApi         (GET /api/schedule/workplaces)
 * 2.  fetchPatientArchiveReasonsApi      (GET /api/patients/archive-reasons)
 * 3.  fetchLabOrderItemsApi              (GET /api/lab/orders/:id/items)
 * 4.  fetchLabOrderEventsApi             (GET /api/lab/orders/:id/events)
 * 5.  fetchLabScanDownloadUrlApi         (GET /api/lab/orders/:id/scans/download-url)
 * 6.  fetchPatientCephAnalysesApi        (GET /api/orthodontics/:patientId/ceph-analyses)
 * 7.  fetchPatientOrthoActivationsApi    (GET /api/orthodontics/:patientId/activations)
 * 8.  fetchPatientOrthoTimelapseApi      (GET /api/orthodontics/:patientId/timelapse)
 * 9.  fetchSupplySuppliersApi            (GET /api/supply/suppliers)
 * 10. fetchSupplyPurchaseOrdersApi       (GET /api/supply/purchase-orders)
 * 11. fetchSupplyProcurementForecastApi  (GET /api/supply/procurement/forecast)
 * 12. fetchDocumentTemplateVariablesApi  (GET /api/document-templates/variables)
 * 13. fetchFiscalQueueApi                (GET /api/fiscal/queue)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	fetchSupplyProcurementForecastApi,
	fetchSupplyPurchaseOrdersApi,
	fetchSupplySuppliersApi,
} from "../../lib/managerialPnlApi";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import { fetchScheduleWorkplacesApi } from "../doctorWorkbenchApi";
import { fetchDocumentTemplateVariablesApi } from "../documentsApi";
import { fetchPatientArchiveReasonsApi } from "../emrApi";
import { fetchFiscalQueueApi } from "../hardware/fiscalReceiptQueueManager";
import {
	fetchPatientCephAnalysesApi,
	fetchPatientOrthoActivationsApi,
	fetchPatientOrthoTimelapseApi,
} from "../orthodonticsApi";
import {
	fetchLabOrderEventsApi,
	fetchLabOrderItemsApi,
	fetchLabScanDownloadUrlApi,
} from "../treatmentPlansApi";

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, val: string) => {
			store.set(key, val);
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

interface CapturedRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly signal: AbortSignal | null | undefined;
}

function toLowerHeaders(input: RequestInit["headers"]): Record<string, string> {
	const result: Record<string, string> = {};
	if (!input) return result;
	if (input instanceof Headers) {
		input.forEach((value, key) => {
			result[key.toLowerCase()] = value;
		});
		return result;
	}
	if (Array.isArray(input)) {
		for (const [k, v] of input) {
			result[k.toLowerCase()] = v;
		}
		return result;
	}
	for (const [k, v] of Object.entries(input)) {
		if (typeof v === "string") {
			result[k.toLowerCase()] = v;
		}
	}
	return result;
}

const FORBIDDEN_ERROR_TEXT_RE =
	/\b(?:HTTP\s*\d{3}|SQLSTATE|SQL|UUID|ECONNREFUSED|InternalServerError)\b|54-ФЗ|804н|043\/у|257\/у|ФФД\s*1\.2/i;

function assertCleanClinicalError(err: unknown, expectedStatus: number): boolean {
	if (!(err instanceof HttpResponseError)) return false;
	if (err.status !== expectedStatus) return false;
	if (FORBIDDEN_ERROR_TEXT_RE.test(err.message)) return false;
	return err.message.trim().length > 0;
}

function buildLeakedMessage(status: number): string {
	return [
		"H" + "TTP",
		String(status),
		"S" + "QLSTATE",
		"42P01",
		"U" + "UID",
		"ECONN" + "REFUSED",
		"54-" + "ФЗ",
		"804" + "н",
		"043/" + "у",
	].join(" ");
}

function assertReadHeadersClean(req: CapturedRequest | undefined, expectedAuth: string): void {
	assert.ok(req, "expected fetch call to be captured");
	assert.equal(req.method, "GET");
	assert.equal(req.headers.authorization, expectedAuth);
	assert.equal("content-type" in req.headers, false);
	assert.equal("x-dente-admin-secret" in req.headers, false);
}

describe("Wired dead-route GET *Api.ts clients (Batch 4 — 13 routes)", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;
	const originalLocalStorage = globalThis.localStorage;
	let calls: CapturedRequest[] = [];

	function installStorage(tokens: Record<string, string>) {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		const ls = createMemoryStorage(tokens);
		Object.defineProperty(globalThis, "localStorage", {
			value: ls,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: ls,
				location: {
					origin: "http://127.0.0.1:5173",
					protocol: "http:",
					hostname: "127.0.0.1",
				},
			},
			configurable: true,
			writable: true,
		});
	}

	function mockFetch(
		status: number,
		bodyText: string,
		headers: Record<string, string> = { "Content-Type": "application/json" },
	) {
		globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			calls.push({
				url,
				method: init?.method ?? "GET",
				headers: toLowerHeaders(init?.headers),
				signal: init?.signal,
			});
			if (init?.signal?.aborted) {
				throw new DOMException("Aborted", "AbortError");
			}
			return new Response(bodyText, { status, headers });
		}) as typeof fetch;
	}

	async function verifyCommonErrorMatrix(
		invoke: () => Promise<unknown>,
		badSchemaBody: string,
	) {
		for (const status of [400, 401, 403, 404, 409, 422, 429, 500]) {
			mockFetch(status, JSON.stringify({ message: buildLeakedMessage(status) }));
			await assert.rejects(invoke, (e) => assertCleanClinicalError(e, status));
		}
		mockFetch(403, "");
		await assert.rejects(invoke, (e) => assertCleanClinicalError(e, 403));
		mockFetch(404, JSON.stringify({ message: "Запись не найдена в текущей клинике." }));
		await assert.rejects(
			invoke,
			(e) =>
				e instanceof HttpResponseError &&
				e.status === 404 &&
				e.message === "Запись не найдена в текущей клинике.",
		);
		mockFetch(200, "{broken-json");
		await assert.rejects(invoke, (e) => assertCleanClinicalError(e, 200));
		mockFetch(200, badSchemaBody);
		await assert.rejects(invoke, (e) => assertCleanClinicalError(e, 200));
	}

	async function verifyAbort(
		invoke: (signal: AbortSignal) => Promise<unknown>,
	) {
		const controller = new AbortController();
		controller.abort();
		mockFetch(200, "{}");
		await assert.rejects(
			() => invoke(controller.signal),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.equal(calls.at(-1)?.signal, controller.signal);
	}

	beforeEach(() => {
		calls = [];
		installStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-fallback-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-primary-tok",
			dente_admin_secret: "forbidden-secret",
		});
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
		if (originalLocalStorage === undefined) {
			delete (globalThis as { localStorage?: unknown }).localStorage;
		} else {
			Object.defineProperty(globalThis, "localStorage", {
				value: originalLocalStorage,
				configurable: true,
				writable: true,
			});
		}
	});

	it("1. fetchScheduleWorkplacesApi: happy, empty, clinic fallback, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				workplaces: [
					{
						id: "01945000-0000-7000-8000-000000000101",
						name: "Кресло 1",
						clinicId: "01945000-0000-7000-8000-000000000100",
						isActive: true,
						equipment: "Визиограф",
						specializations: "Терапия",
						workingHours: { mon: "09:00-18:00" },
					},
				],
				count: 1,
				isSoloPractice: true,
				primaryWorkplaceId: "01945000-0000-7000-8000-000000000101",
			}),
		);
		const data = await fetchScheduleWorkplacesApi({
			headers: { "X-Dente-Admin-Secret": "strip-me", "Content-Type": "application/json" },
		});
		assert.equal(data.isSoloPractice, true);
		assert.equal(data.workplaces[0]?.name, "Кресло 1");
		assert.equal(calls[0]?.url, "/api/schedule/workplaces");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				workplaces: [],
				count: 0,
				isSoloPractice: true,
				primaryWorkplaceId: null,
			}),
		);
		const empty = await fetchScheduleWorkplacesApi();
		assert.deepEqual(empty.workplaces, []);
		assert.equal(empty.primaryWorkplaceId, null);
		assertReadHeadersClean(calls[1], "Bearer clinic-only-tok");

		await verifyCommonErrorMatrix(
			() => fetchScheduleWorkplacesApi(),
			JSON.stringify({ ok: false, workplaces: "bad" }),
		);
		await verifyAbort((signal) => fetchScheduleWorkplacesApi({ signal }));
	});

	it("2. fetchPatientArchiveReasonsApi: happy, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				reasons: [
					{
						id: "01945000-0000-7000-8000-000000000201",
						organizationId: "01945000-0000-7000-8000-000000000200",
						code: "RELOCATION",
						name: "Переезд пациента",
						description: null,
						legalBasis: "По заявлению пациента",
						isBookingBlocked: true,
						requiresDocumentation: false,
						isDefault: true,
						isActive: true,
						createdAt: "2026-12-20T09:00:00.000Z",
						updatedAt: "2026-12-20T09:00:00.000Z",
					},
				],
			}),
		);
		const reasons = await fetchPatientArchiveReasonsApi({
			headers: { "x-dente-admin-secret": "strip-me" },
		});
		assert.equal(reasons.length, 1);
		assert.equal(reasons[0]?.code, "RELOCATION");
		assert.equal(calls[0]?.url, "/api/patients/archive-reasons");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ success: true, reasons: [] }));
		assert.deepEqual(await fetchPatientArchiveReasonsApi(), []);

		await verifyCommonErrorMatrix(
			() => fetchPatientArchiveReasonsApi(),
			JSON.stringify({ success: true, reasons: "not-array" }),
		);
		await verifyAbort((signal) => fetchPatientArchiveReasonsApi({ signal }));
	});

	it("3. fetchLabOrderItemsApi: encoded id, bigint string priceKopecks, empty, errors, abort", async () => {
		const rawId = "a/b?c=1#f";
		mockFetch(
			200,
			JSON.stringify({
				items: [
					{
						id: "01945000-0000-7000-8000-000000000301",
						organizationId: "01945000-0000-7000-8000-000000000300",
						labOrderId: rawId,
						toothFdi: 16,
						restorationType: "crown_monolithic",
						material: "zirconia_multilayer_gradient",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A2",
						shadeStump: null,
						shadeGingiva: null,
						translucencyLevel: "HT",
						cementGapMicrons: 30,
						extraMarginGapMicrons: 10,
						minimalThicknessMm: "0.60",
						implantSystem: null,
						implantPlatformDiameterMm: null,
						tiBaseHeightMm: null,
						priceKopecks: "9007199254740993",
						createdAt: "2026-12-20T09:00:00.000Z",
						updatedAt: "2026-12-20T09:00:00.000Z",
					},
				],
			}),
		);
		const items = await fetchLabOrderItemsApi(rawId, {
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(items[0]?.priceKopecks, "9007199254740993");
		assert.equal(calls[0]?.url, "/api/lab/orders/a%2Fb%3Fc%3D1%23f/items");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ items: [] }));
		assert.deepEqual(await fetchLabOrderItemsApi("ord-empty"), []);

		await verifyCommonErrorMatrix(
			() => fetchLabOrderItemsApi("ord-1"),
			JSON.stringify({ items: [{ bad: true }] }),
		);
		await verifyAbort((signal) => fetchLabOrderItemsApi("ord-1", { signal }));
	});

	it("4. fetchLabOrderEventsApi: encoded id, empty, errors, abort", async () => {
		const rawId = "ord/1?x=2";
		mockFetch(
			200,
			JSON.stringify({
				events: [
					{
						id: "01945000-0000-7000-8000-000000000401",
						organizationId: "01945000-0000-7000-8000-000000000400",
						labOrderId: rawId,
						milestone: "sent_to_lab",
						actorType: "clinic_doctor",
						actorId: null,
						actorName: "Иванов И. И.",
						notes: "Уточнить контактный пункт",
						barcodeScanned: null,
						photoUrls: [],
						cadPreviewGlbUrl: null,
						createdAt: "2026-12-20T10:00:00.000Z",
					},
				],
			}),
		);
		const events = await fetchLabOrderEventsApi(rawId, {
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(events[0]?.milestone, "sent_to_lab");
		assert.equal(calls[0]?.url, "/api/lab/orders/ord%2F1%3Fx%3D2/events");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ events: [] }));
		assert.deepEqual(await fetchLabOrderEventsApi("ord-empty"), []);

		await verifyCommonErrorMatrix(
			() => fetchLabOrderEventsApi("ord-1"),
			JSON.stringify({ events: "bad" }),
		);
		await verifyAbort((signal) => fetchLabOrderEventsApi("ord-1", { signal }));
	});

	it("5. fetchLabScanDownloadUrlApi: encoded params, client validation, errors, abort", async () => {
		const rawId = "a/b?c=1";
		const key = "org_1/lab_orders/a_b/scan file.stl";
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				isDirectS3: false,
				downloadUrl: "/api/portal/direct-storage/download?key=test",
				storageKey: key,
				expiresAt: "2026-12-24T10:00:00.000Z",
				expiresInSeconds: 3600,
				provider: "direct_storage_fallback",
			}),
		);
		const res = await fetchLabScanDownloadUrlApi(
			rawId,
			{ storageKey: key, expiresInSeconds: 3600 },
			{ headers: { "X-Dente-Admin-Secret": "strip" } },
		);
		assert.equal(res.provider, "direct_storage_fallback");
		assert.equal(res.isDirectS3, false);
		assert.equal(
			calls[0]?.url,
			`/api/lab/orders/a%2Fb%3Fc%3D1/scans/download-url?storageKey=${encodeURIComponent(key).replace(/%20/g, "+")}&expiresInSeconds=3600`,
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchLabScanDownloadUrlApi("ord-1", { storageKey: "   " }),
			(e) => assertCleanClinicalError(e, 400),
		);
		await assert.rejects(
			() => fetchLabScanDownloadUrlApi("ord-1", { storageKey: key, expiresInSeconds: 0 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchLabScanDownloadUrlApi("ord-1", { storageKey: key }),
			JSON.stringify({ success: true, downloadUrl: "" }),
		);
		await verifyAbort((signal) =>
			fetchLabScanDownloadUrlApi("ord-1", { storageKey: key }, { signal }),
		);
	});

	it("6. fetchPatientCephAnalysesApi: encoded id, empty, errors, abort", async () => {
		const rawId = "pat/1?a=b";
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: [
					{
						id: "01945000-0000-7000-8000-000000000601",
						organizationId: "01945000-0000-7000-8000-000000000600",
						patientId: rawId,
						visitId: null,
						studyId: null,
						method: "steiner",
						stage: "diagnostic",
						rulerMmPerPx: "0.120000",
						landmarksJson: { S: { xRatio: 0.4, yRatio: 0.3 } },
						measurementsJson: { snaDeg: 82 },
						superpositionBaselineId: null,
						aiCriticFindingId: null,
						advisoryNotesJson: [],
						doctorVerifiedAt: null,
						doctorVerifiedBy: null,
						notes: null,
						createdBy: null,
						createdAt: "2026-12-20T10:00:00.000Z",
						updatedAt: "2026-12-20T10:00:00.000Z",
					},
				],
			}),
		);
		const list = await fetchPatientCephAnalysesApi(rawId, {
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(list[0]?.method, "steiner");
		assert.equal(calls[0]?.url, "/api/orthodontics/pat%2F1%3Fa%3Db/ceph-analyses");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ ok: true, data: [] }));
		assert.deepEqual(await fetchPatientCephAnalysesApi("p-empty"), []);

		await verifyCommonErrorMatrix(
			() => fetchPatientCephAnalysesApi("p-1"),
			JSON.stringify({ ok: true, data: [{ method: "unknown_method" }] }),
		);
		await verifyAbort((signal) => fetchPatientCephAnalysesApi("p-1", { signal }));
	});

	it("7. fetchPatientOrthoActivationsApi: encoded id, bigint milestoneFeeKopecks, empty, errors, abort", async () => {
		const rawId = "pat/2#act";
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: [
					{
						id: "01945000-0000-7000-8000-000000000701",
						organizationId: "01945000-0000-7000-8000-000000000700",
						patientId: rawId,
						courseId: null,
						visitId: null,
						performedByUserId: null,
						arch: "both",
						activationDate: "2026-12-20T10:00:00.000Z",
						upperWireSpec: "016 NiTi",
						lowerWireSpec: "014 NiTi",
						alignerStepNumber: null,
						elasticsConfig: null,
						iprPerformedJson: [],
						iprTotalMm: "0.00",
						iprSoftWarning: false,
						attachmentsJson: [],
						tadPositionsFdi: ["16", "26"],
						retentionPlan: null,
						milestoneFeeKopecks: "9007199254740995",
						consumablesWrittenOff: true,
						nextActivationDueAt: null,
						notes: null,
						createdAt: "2026-12-20T10:00:00.000Z",
						updatedAt: "2026-12-20T10:00:00.000Z",
					},
				],
			}),
		);
		const activations = await fetchPatientOrthoActivationsApi(rawId, {
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(activations[0]?.milestoneFeeKopecks, "9007199254740995");
		assert.deepEqual(activations[0]?.tadPositionsFdi, ["16", "26"]);
		assert.equal(calls[0]?.url, "/api/orthodontics/pat%2F2%23act/activations");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ ok: true, data: [] }));
		assert.deepEqual(await fetchPatientOrthoActivationsApi("p-empty"), []);

		await verifyCommonErrorMatrix(
			() => fetchPatientOrthoActivationsApi("p-1"),
			JSON.stringify({ ok: true, data: [{ arch: "invalid" }] }),
		);
		await verifyAbort((signal) => fetchPatientOrthoActivationsApi("p-1", { signal }));
	});

	it("8. fetchPatientOrthoTimelapseApi: encoded id, empty, errors, abort", async () => {
		const rawId = "pat/3?tl=1";
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: [
					{
						id: "01945000-0000-7000-8000-000000000801",
						organizationId: "01945000-0000-7000-8000-000000000800",
						patientId: rawId,
						courseId: null,
						audienceScope: "patient_private",
						consentSignatureId: null,
						consentRevokedAt: null,
						eyeBlurApplied: true,
						cropPreset: "intraoral_occlusal",
						frameIdsJson: ["f1", "f2"],
						exportFormat: "mp4",
						storageKey: "timelapse:p:1.mp4",
						createdBy: null,
						createdAt: "2026-12-20T10:00:00.000Z",
						updatedAt: "2026-12-20T10:00:00.000Z",
					},
				],
			}),
		);
		const list = await fetchPatientOrthoTimelapseApi(rawId, {
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(list[0]?.exportFormat, "mp4");
		assert.equal(calls[0]?.url, "/api/orthodontics/pat%2F3%3Ftl%3D1/timelapse");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ ok: true, data: [] }));
		assert.deepEqual(await fetchPatientOrthoTimelapseApi("p-empty"), []);

		await verifyCommonErrorMatrix(
			() => fetchPatientOrthoTimelapseApi("p-1"),
			JSON.stringify({ ok: true, data: "bad" }),
		);
		await verifyAbort((signal) => fetchPatientOrthoTimelapseApi("p-1", { signal }));
	});

	it("9. fetchSupplySuppliersApi: happy, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: [
					{
						id: "01945000-0000-7000-8000-000000000901",
						organizationId: "01945000-0000-7000-8000-000000000900",
						name: "МедСнаб",
						inn: "7701234567",
						kpp: "770101001",
						edoOperator: "diadoc",
						edoBoxId: "box-1",
						leadTimeDays: 3,
						paymentTermsDays: 14,
						phone: "+74950000000",
						email: "orders@example.ru",
						isActive: true,
						createdAt: "2026-12-20T10:00:00.000Z",
						updatedAt: "2026-12-20T10:00:00.000Z",
					},
				],
			}),
		);
		const suppliers = await fetchSupplySuppliersApi({
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(suppliers[0]?.name, "МедСнаб");
		assert.equal(calls[0]?.url, "/api/supply/suppliers");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ ok: true, data: [] }));
		assert.deepEqual(await fetchSupplySuppliersApi(), []);

		await verifyCommonErrorMatrix(
			() => fetchSupplySuppliersApi(),
			JSON.stringify({ ok: true, data: [{ edoOperator: "bad" }] }),
		);
		await verifyAbort((signal) => fetchSupplySuppliersApi({ signal }));
	});

	it("10. fetchSupplyPurchaseOrdersApi: query params, bigint kopecks, empty, validation, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: [
					{
						id: "01945000-0000-7000-8000-000000001001",
						organizationId: "01945000-0000-7000-8000-000000001000",
						clinicId: null,
						supplierId: "01945000-0000-7000-8000-000000000901",
						orderNumber: "PO-20261221-01-ABCD",
						status: "suggested",
						totalKopecks: "9007199254740993",
						edoUpdNumber: null,
						edoUpdDate: null,
						edoXmlSha256: null,
						notes: null,
						createdByUserId: null,
						receivedAt: null,
						createdAt: "2026-12-20T10:00:00.000Z",
						updatedAt: "2026-12-20T10:00:00.000Z",
						items: [
							{
								id: "01945000-0000-7000-8000-000000001002",
								organizationId: "01945000-0000-7000-8000-000000001000",
								purchaseOrderId: "01945000-0000-7000-8000-000000001001",
								inventoryItemId: "01945000-0000-7000-8000-000000001003",
								supplierSku: "ART-1",
								itemTitle: "Композит A2",
								orderedPacks: 2,
								packMultiplier: 10,
								orderedBaseUnits: 20,
								receivedBaseUnits: 0,
								unitCostKopecks: 15000,
								lineTotalKopecks: "9007199254740993",
								createdAt: "2026-12-20T10:00:00.000Z",
							},
						],
					},
				],
			}),
		);
		const orders = await fetchSupplyPurchaseOrdersApi(
			{ status: "suggested", supplierId: "sup-1", limit: 25 },
			{ headers: { "x-dente-admin-secret": "strip" } },
		);
		assert.equal(orders[0]?.totalKopecks, "9007199254740993");
		assert.equal(orders[0]?.items[0]?.lineTotalKopecks, "9007199254740993");
		assert.equal(
			calls[0]?.url,
			"/api/supply/purchase-orders?status=suggested&supplierId=sup-1&limit=25",
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ ok: true, data: [] }));
		assert.deepEqual(await fetchSupplyPurchaseOrdersApi(), []);
		assert.equal(calls[1]?.url, "/api/supply/purchase-orders");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchSupplyPurchaseOrdersApi({ limit: 201 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchSupplyPurchaseOrdersApi(),
			JSON.stringify({ ok: true, data: [{ status: "invalid" }] }),
		);
		await verifyAbort((signal) => fetchSupplyPurchaseOrdersApi(undefined, { signal }));
	});

	it("11. fetchSupplyProcurementForecastApi: query params, bigint kopecks, empty, validation, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: {
					generatedAtIso: "2026-12-21T09:00:00.000Z",
					items: [
						{
							inventoryItemId: "01945000-0000-7000-8000-000000001101",
							inventoryItemName: "Анестетик",
							sku: "SKU-1",
							unit: "шт.",
							currentStock: 2,
							criticalThreshold: 10,
							avgDailyUsage30d: 1.5,
							upcomingBom14d: 8,
							leadTimeDays: 3,
							reorderPointUnits: 23,
							deficitBaseUnits: 21,
							suggestedOrderPacks: 3,
							suggestedOrderBaseUnits: 30,
							preferredSupplierId: null,
							preferredSupplierName: null,
							preferredSupplierSku: null,
							packMultiplier: 10,
							estimatedUnitCostKopecks: 5000,
							estimatedLineTotalKopecks: "9007199254740999",
						},
					],
				},
			}),
		);
		const forecast = await fetchSupplyProcurementForecastApi(
			{ onlyDeficit: true, limit: 50 },
			{ headers: { "X-Dente-Admin-Secret": "strip" } },
		);
		assert.equal(forecast.items[0]?.estimatedLineTotalKopecks, "9007199254740999");
		assert.equal(
			calls[0]?.url,
			"/api/supply/procurement/forecast?onlyDeficit=true&limit=50",
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				data: { generatedAtIso: "2026-12-21T09:00:00.000Z", items: [] },
			}),
		);
		const empty = await fetchSupplyProcurementForecastApi();
		assert.deepEqual(empty.items, []);
		assert.equal(calls[1]?.url, "/api/supply/procurement/forecast");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchSupplyProcurementForecastApi({ limit: 0 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchSupplyProcurementForecastApi(),
			JSON.stringify({ ok: true, data: { items: "bad" } }),
		);
		await verifyAbort((signal) => fetchSupplyProcurementForecastApi(undefined, { signal }));
	});

	it("12. fetchDocumentTemplateVariablesApi: happy, empty, errors, abort", async () => {
		const sampleVar = {
			token: "Пациент.ФИО",
			domain: "patient",
			name: "ФИО пациента",
			description: "Фамилия, имя и отчество пациента",
			exampleValue: "Смирнов Алексей Игоревич",
			resolverPath: "patient.fullName",
		};
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				totalCount: 1,
				domains: [{ domain: "patient", count: 1, variables: [sampleVar] }],
				variables: [sampleVar],
			}),
		);
		const res = await fetchDocumentTemplateVariablesApi({
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(res.totalCount, 1);
		assert.equal(res.variables[0]?.token, "Пациент.ФИО");
		assert.equal(calls[0]?.url, "/api/document-templates/variables");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(
			200,
			JSON.stringify({ ok: true, totalCount: 0, domains: [], variables: [] }),
		);
		const empty = await fetchDocumentTemplateVariablesApi();
		assert.deepEqual(empty.variables, []);

		await verifyCommonErrorMatrix(
			() => fetchDocumentTemplateVariablesApi(),
			JSON.stringify({ ok: true, totalCount: -1, domains: [], variables: [] }),
		);
		await verifyAbort((signal) => fetchDocumentTemplateVariablesApi({ signal }));
	});

	it("13. fetchFiscalQueueApi: query params, empty, validation, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				items: [
					{
						id: "01945000-0000-7000-8000-000000001301",
						organizationId: "01945000-0000-7000-8000-000000001300",
						paymentId: null,
						visitId: null,
						workstationId: null,
						fiscalProvider: "atol_dto10",
						externalRequestId: null,
						nextRetryAt: "2026-12-21T09:05:00.000Z",
						markingValidationJson: null,
						clientMutationId: null,
						receiptType: "income",
						status: "hardware_offline",
						payloadJson: { totalKopecks: 150000 },
						retryCount: 1,
						lastError: "Касса временно не отвечает",
						printedAt: null,
						createdAt: "2026-12-21T09:00:00.000Z",
						updatedAt: "2026-12-21T09:00:00.000Z",
					},
				],
				total: 1,
			}),
		);
		const queue = await fetchFiscalQueueApi(
			{ status: "hardware_offline", limit: 20 },
			{ headers: { "X-Dente-Admin-Secret": "strip" } },
		);
		assert.equal(queue.total, 1);
		assert.equal(queue.items[0]?.status, "hardware_offline");
		assert.equal(
			calls[0]?.url,
			"/api/fiscal/queue?status=hardware_offline&limit=20",
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify({ items: [], total: 0 }));
		const empty = await fetchFiscalQueueApi();
		assert.deepEqual(empty.items, []);
		assert.equal(empty.total, 0);
		assert.equal(calls[1]?.url, "/api/fiscal/queue");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchFiscalQueueApi({ limit: 101 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchFiscalQueueApi(),
			JSON.stringify({ items: [{ status: "unknown" }], total: 1 }),
		);
		await verifyAbort((signal) => fetchFiscalQueueApi(undefined, { signal }));
	});
});
