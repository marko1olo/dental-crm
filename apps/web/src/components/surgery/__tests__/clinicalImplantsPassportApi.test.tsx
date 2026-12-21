/**
 * clinicalImplantsPassportApi.test.tsx — Честные 6G контрактные и UI-тесты для 3 подключённых эндпоинтов:
 * 1. GET  /api/clinical/implants/:patientId/passports
 * 2. POST /api/clinical/implants/scan-install
 * 3. POST /api/clinical/implants/:installationId/isq
 * (плюс типизированный GET /api/clinical/implants/patient/:patientId для привязки installationId).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage";
import { ChairsideSurgeryHubModal } from "../ChairsideSurgeryHubModal";
import {
	computeDaysPostOp,
	fetchPatientImplantInstallationsApi,
	fetchPatientImplantPassportsApi,
	recordImplantIsqApi,
	scanInstallImplantApi,
	type ImplantPassportWithCheckpointsDto,
} from "../surgeryHubApi";
import { PatientImplantPassportsView } from "../modules/PatientImplantPassportsPanel";

const PATIENT_UUID = "01945000-0000-7000-8000-000000000101";
const INSTALLATION_UUID = "01945000-0000-7000-8000-000000000202";
const PASSPORT_UUID = "01945000-0000-7000-8000-000000000303";
const CHECKPOINT_UUID = "01945000-0000-7000-8000-000000000404";
const CUSTOM_IDEMP_UUID = "01945000-0000-7000-8000-000000000505";
const ORG_UUID = "01945000-0000-7000-8000-000000000001";

const FORBIDDEN_ERROR_TEXT_RE =
	/\b(?:HTTP\s*\d{3}|SQLSTATE|SQL|UUID|ECONNREFUSED|InternalServerError)\b|54-ФЗ|804н|043\/у|257\/у|ФФД\s*1\.2/i;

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
	readonly bodyText: string;
	readonly signal: AbortSignal | null | undefined;
}

function toLowerHeaders(input: RequestInit["headers"]): Record<string, string> {
	const out: Record<string, string> = {};
	if (!input) return out;
	if (input instanceof Headers) {
		input.forEach((v, k) => {
			out[k.toLowerCase()] = v;
		});
		return out;
	}
	if (Array.isArray(input)) {
		for (const [k, v] of input) {
			out[k.toLowerCase()] = v;
		}
		return out;
	}
	for (const [k, v] of Object.entries(input)) {
		if (typeof v === "string") out[k.toLowerCase()] = v;
	}
	return out;
}

function assertCleanClinicalError(err: unknown, expectedStatus: number): boolean {
	if (!(err instanceof HttpResponseError)) return false;
	if (err.status !== expectedStatus) return false;
	if (FORBIDDEN_ERROR_TEXT_RE.test(err.message)) return false;
	return err.message.trim().length > 0;
}

function buildSamplePassport(
	overrides: Partial<ImplantPassportWithCheckpointsDto> = {},
): ImplantPassportWithCheckpointsDto {
	return {
		id: PASSPORT_UUID,
		organizationId: ORG_UUID,
		patientId: PATIENT_UUID,
		visitId: null,
		installedByDoctorId: null,
		toothNumber: 46,
		stockItemId: null,
		stockBatchId: null,
		gtin: "08806140001234",
		lotNumber: "24C1102",
		serialNumber: "SN-4601",
		catalogArticle: "TS3S4010S",
		expiryDate: "2028-10-31",
		manufacturerName: "Osstem",
		systemName: "TS III SA",
		diameterMm: 4.0,
		lengthMm: 10.0,
		boneDensityType: "D2",
		sinusLiftPerformed: false,
		primaryTorqueNcm: 35,
		primaryIsq: 74,
		secondaryIsq: null,
		installedAt: "2026-12-01T10:00:00.000Z",
		expectedLoadingDate: "2027-02-23",
		loadedAt: null,
		explantedAt: null,
		explantationReason: null,
		status: "osseointegrating",
		warrantyCertificateId: null,
		manufacturerClaimJson: null,
		createdAt: "2026-12-01T10:00:00.000Z",
		updatedAt: "2026-12-01T10:00:00.000Z",
		checkpoints: [
			{
				id: CHECKPOINT_UUID,
				passportId: PASSPORT_UUID,
				milestoneType: "suture_removal",
				dueDate: "2026-12-11",
				completedAt: null,
				isqValue: null,
				torqueNcm: null,
				clinicalNotes: null,
				status: "pending",
				completedByUserId: null,
				createdAt: "2026-12-01T10:00:00.000Z",
				updatedAt: "2026-12-01T10:00:00.000Z",
			},
			{
				id: "01945000-0000-7000-8000-000000000405",
				passportId: PASSPORT_UUID,
				milestoneType: "control_xray_1m",
				dueDate: "2026-12-31",
				completedAt: null,
				isqValue: null,
				torqueNcm: null,
				clinicalNotes: null,
				status: "completed",
				completedByUserId: null,
				createdAt: "2026-12-01T10:00:00.000Z",
				updatedAt: "2026-12-01T10:00:00.000Z",
			},
		],
		...overrides,
	};
}

describe("Implant Passports, Scan-Install & ISQ API Clients + UI", () => {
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

	function mockFetch(status: number, bodyText: string) {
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
				bodyText: typeof init?.body === "string" ? init.body : "",
				signal: init?.signal,
			});
			if (init?.signal?.aborted) {
				throw new DOMException("Aborted", "AbortError");
			}
			return new Response(bodyText, {
				status,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;
	}

	async function verifyErrorMatrix(invoke: () => Promise<unknown>, badSchemaJson: string) {
		for (const status of [400, 401, 403, 404, 409, 422, 429, 500]) {
			mockFetch(
				status,
				JSON.stringify({ message: "HTTP 500 SQLSTATE UUID ECONNREFUSED 54-ФЗ 804н 043/у" }),
			);
			await assert.rejects(invoke, (e) => assertCleanClinicalError(e, status));
		}
		mockFetch(403, "");
		await assert.rejects(invoke, (e) => assertCleanClinicalError(e, 403));
		mockFetch(200, "{broken");
		await assert.rejects(invoke, (e) => assertCleanClinicalError(e, 200));
		mockFetch(200, badSchemaJson);
		await assert.rejects(invoke, (e) => assertCleanClinicalError(e, 200));
	}

	beforeEach(() => {
		calls = [];
		installStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-fallback-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-primary-tok",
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

	it("1. fetchPatientImplantPassportsApi: envelope, empty, auth priority, admin secret stripped, errors & abort", async () => {
		const sample = buildSamplePassport();
		mockFetch(200, JSON.stringify({ success: true, data: { passports: [sample] } }));
		const rows = await fetchPatientImplantPassportsApi(PATIENT_UUID, {
			headers: { "X-Dente-Admin-Secret": "must-strip", "Content-Type": "application/json" },
		});
		assert.equal(rows.length, 1);
		assert.equal(rows[0]?.toothNumber, 46);
		assert.equal(rows[0]?.checkpoints.length, 2);
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.url, `/api/clinical/implants/${PATIENT_UUID}/passports`);
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal("content-type" in (calls[0]?.headers ?? {}), false);

		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		mockFetch(200, JSON.stringify({ passports: [] }));
		const emptyRows = await fetchPatientImplantPassportsApi(PATIENT_UUID);
		assert.deepEqual(emptyRows, []);
		assert.equal(calls[1]?.headers.authorization, "Bearer clinic-only-tok");

		const beforeBadId = calls.length;
		await assert.rejects(
			() => fetchPatientImplantPassportsApi("not-a-uuid"),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeBadId);

		await verifyErrorMatrix(
			() => fetchPatientImplantPassportsApi(PATIENT_UUID),
			JSON.stringify({ passports: [{ id: "bad", status: "unknown" }] }),
		);

		const controller = new AbortController();
		controller.abort();
		mockFetch(200, JSON.stringify({ passports: [] }));
		await assert.rejects(
			() => fetchPatientImplantPassportsApi(PATIENT_UUID, { signal: controller.signal }),
			(e) => e instanceof Error && e.name === "AbortError",
		);
	});

	it("2. scanInstallImplantApi: POST with Idempotency-Key, validation, 403/422/500 rejections & malformed schema", async () => {
		const sample = buildSamplePassport();
		mockFetch(
			201,
			JSON.stringify({
				passport: sample,
				checkpoints: sample.checkpoints,
				qrToken: "qr-tok-1234567890",
				qrPublicPath: "/api/public/implant-passport/qr-tok-1234567890",
				parsedUdi: null,
				stockDeducted: true,
				mdlpEnqueued: false,
			}),
		);
		const res = await scanInstallImplantApi(
			{
				patientId: PATIENT_UUID,
				toothNumber: 46,
				gtin: "08806140001234",
				lotNumber: "24C1102",
			},
			{
				headers: { "X-Dente-Admin-Secret": "strip" },
			},
		);
		assert.equal(res.stockDeducted, true);
		assert.equal(res.qrPublicPath, "/api/public/implant-passport/qr-tok-1234567890");
		assert.equal(calls[0]?.method, "POST");
		assert.equal(calls[0]?.url, "/api/clinical/implants/scan-install");
		assert.match(calls[0]?.headers["idempotency-key"] ?? "", /^[0-9a-f-]{36}$/i);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(
			201,
			JSON.stringify({
				passport: sample,
				checkpoints: [],
				qrToken: "qr-tok-2",
				qrPublicPath: "/api/public/implant-passport/qr-tok-2",
				parsedUdi: null,
				stockDeducted: false,
				mdlpEnqueued: false,
			}),
		);
		await scanInstallImplantApi(
			{
				patientId: PATIENT_UUID,
				toothNumber: 36,
				rawGs1Datamatrix: "(01)08806140001234(17)281031(10)24C1102",
			},
			{ idempotencyKey: CUSTOM_IDEMP_UUID },
		);
		assert.equal(calls[1]?.headers["idempotency-key"], CUSTOM_IDEMP_UUID);

		const beforeBad = calls.length;
		await assert.rejects(
			() => scanInstallImplantApi({ patientId: PATIENT_UUID, toothNumber: 55, gtin: "08806140001234", lotNumber: "L1" }),
			(e) => assertCleanClinicalError(e, 400),
		);
		await assert.rejects(
			() => scanInstallImplantApi({ patientId: PATIENT_UUID, toothNumber: 46 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		await assert.rejects(
			() => scanInstallImplantApi({ patientId: PATIENT_UUID, toothNumber: 46, gtin: "123", lotNumber: "L1" }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeBad);

		await verifyErrorMatrix(
			() =>
				scanInstallImplantApi({
					patientId: PATIENT_UUID,
					toothNumber: 46,
					gtin: "08806140001234",
					lotNumber: "24C1102",
				}),
			JSON.stringify({ passport: null, checkpoints: [] }),
		);
	});

	it("3. recordImplantIsqApi: POST with Idempotency-Key, biological dip evaluation, bounds & errors", async () => {
		mockFetch(
			201,
			JSON.stringify({
				success: true,
				measurement: {
					id: "01945000-0000-7000-8000-000000000601",
					organizationId: ORG_UUID,
					installationId: INSTALLATION_UUID,
					measuredByDoctorId: null,
					visitId: null,
					measuredAt: "2026-12-21T10:00:00.000Z",
					daysPostOp: 21,
					isqMesiodistal: 64,
					isqBuccolingual: 66,
					isqDistopalatal: null,
					isqMean: "65.00",
					isqAnisotropyDelta: 2,
					stabilityStatus: "biological_dip_phase",
					recommendedLoadingDecision: "Временное снижение стабильности.",
					isBiologicalDipDetected: true,
					smartpegCode: null,
					notes: null,
					createdAt: "2026-12-21T10:00:00.000Z",
				},
				evaluation: {
					status: "biological_dip_phase",
					decisionRationale: "Временное снижение стабильности.",
					isBiologicalDip: true,
				},
			}),
		);

		const res = await recordImplantIsqApi(INSTALLATION_UUID, {
			daysPostOp: 21,
			isqMesiodistal: 64,
			isqBuccolingual: 66,
		});
		assert.equal(res.measurement.isqMean, 65);
		assert.equal(res.evaluation.isBiologicalDip, true);
		assert.equal(calls[0]?.method, "POST");
		assert.equal(calls[0]?.url, `/api/clinical/implants/${INSTALLATION_UUID}/isq`);
		assert.match(calls[0]?.headers["idempotency-key"] ?? "", /^[0-9a-f-]{36}$/i);

		const bodyParsed = JSON.parse(calls[0]?.bodyText || "{}") as Record<string, unknown>;
		assert.equal(bodyParsed.daysPostOp, 21);
		assert.equal(bodyParsed.isqMesiodistal, 64);
		assert.equal(bodyParsed.isqBuccolingual, 66);

		const beforeBad = calls.length;
		await assert.rejects(
			() => recordImplantIsqApi("bad-id", { daysPostOp: 0, isqMesiodistal: 70, isqBuccolingual: 72 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		await assert.rejects(
			() => recordImplantIsqApi(INSTALLATION_UUID, { daysPostOp: 0, isqMesiodistal: 105, isqBuccolingual: 72 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		await assert.rejects(
			() => recordImplantIsqApi(INSTALLATION_UUID, { daysPostOp: -1, isqMesiodistal: 70, isqBuccolingual: 72 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeBad);

		await verifyErrorMatrix(
			() => recordImplantIsqApi(INSTALLATION_UUID, { daysPostOp: 0, isqMesiodistal: 70, isqBuccolingual: 72 }),
			JSON.stringify({ success: true, measurement: {} }),
		);
	});

	it("4. fetchPatientImplantInstallationsApi: typed list, 404 returns empty list, 403 throws & computeDaysPostOp uses timezone", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				installations: [
					{
						id: INSTALLATION_UUID,
						toothNumberFdi: 46,
						implantBrand: "Osstem",
						implantDiameterMm: "4.00",
						implantLengthMm: "10.00",
						installedAt: "2026-12-01T22:30:00.000Z",
						finalInsertionTorqueNcm: "35.00",
						baselineIsq: 74,
						lotNumber: "LOT-46",
					},
				],
			}),
		);
		const list = await fetchPatientImplantInstallationsApi(PATIENT_UUID);
		assert.equal(list.length, 1);
		assert.equal(list[0]?.implantDiameterMm, 4);
		assert.equal(calls[0]?.url, `/api/clinical/implants/patient/${PATIENT_UUID}`);

		mockFetch(404, "");
		assert.deepEqual(await fetchPatientImplantInstallationsApi(PATIENT_UUID), []);

		mockFetch(403, JSON.stringify({ message: "Нет доступа" }));
		await assert.rejects(
			() => fetchPatientImplantInstallationsApi(PATIENT_UUID),
			(e) => assertCleanClinicalError(e, 403),
		);

		const daysMsk = computeDaysPostOp(
			"2026-12-01T22:30:00.000Z",
			"Europe/Moscow",
			new Date("2026-12-03T06:00:00.000Z"),
		);
		assert.equal(daysMsk, 1);
	});

	it("5. PatientImplantPassportsView renders populated, empty, error+retry, unbound & biological dip cleanly without disabled/jargon", () => {
		const baseProps = {
			patientId: PATIENT_UUID,
			defaultToothFdi: 46,
			passports: [] as readonly ImplantPassportWithCheckpointsDto[],
			isLoadingPassports: false,
			passportsError: null as string | null,
			onRetryLoad: () => {},
			installations: [
				{
					id: INSTALLATION_UUID,
					toothNumberFdi: 46,
					implantBrand: "Osstem",
					implantDiameterMm: 4,
					implantLengthMm: 10,
					installedAt: "2026-12-01T10:00:00.000Z",
					finalInsertionTorqueNcm: 35,
					baselineIsq: 74,
					lotNumber: "24C1102",
				},
			],
			isLoadingInstallations: false,
			isScanFormOpen: false,
			onToggleScanForm: () => {},
			scanMode: "barcode" as const,
			onChangeScanMode: () => {},
			scanTooth: "46",
			onChangeScanTooth: () => {},
			rawBarcode: "",
			onChangeRawBarcode: () => {},
			manualGtin: "",
			onChangeManualGtin: () => {},
			manualLot: "",
			onChangeManualLot: () => {},
			isSubmittingScan: false,
			scanError: null as string | null,
			scanSuccess: null,
			onSubmitScan: () => {},
			isIsqFormOpen: false,
			onToggleIsqForm: () => {},
			selectedInstallationId: INSTALLATION_UUID,
			onChangeSelectedInstallationId: () => {},
			daysPostOp: "21",
			onChangeDaysPostOp: () => {},
			isqAlong: "64",
			onChangeIsqAlong: () => {},
			isqAcross: "66",
			onChangeIsqAcross: () => {},
			isSubmittingIsq: false,
			isqError: null as string | null,
			isqSuccess: null,
			onSubmitIsq: () => {},
		};

		const emptyHtml = renderToString(React.createElement(PatientImplantPassportsView, baseProps));
		assert.ok(emptyHtml.includes("implant-passports-empty"));
		assert.ok(emptyHtml.includes("Добавить по упаковке"));
		assert.ok(!emptyHtml.includes("Нет данных"));

		const populatedHtml = renderToString(
			React.createElement(PatientImplantPassportsView, {
				...baseProps,
				passports: [buildSamplePassport()],
				isScanFormOpen: true,
				isIsqFormOpen: true,
				isqSuccess: {
					success: true,
					measurement: {
						id: "01945000-0000-7000-8000-000000000601",
						organizationId: ORG_UUID,
						installationId: INSTALLATION_UUID,
						measuredByDoctorId: null,
						visitId: null,
						measuredAt: "2026-12-21T10:00:00.000Z",
						daysPostOp: 21,
						isqMesiodistal: 64,
						isqBuccolingual: 66,
						isqDistopalatal: null,
						isqMean: 65,
						isqAnisotropyDelta: 2,
						stabilityStatus: "biological_dip_phase",
						recommendedLoadingDecision: "Избегайте перегрузки.",
						isBiologicalDipDetected: true,
						smartpegCode: null,
						notes: null,
						createdAt: "2026-12-21T10:00:00.000Z",
					},
					evaluation: {
						status: "biological_dip_phase",
						decisionRationale: "Избегайте перегрузки.",
						isBiologicalDip: true,
					},
				},
			}),
		);
		assert.ok(populatedHtml.includes("implant-passport-item-46"));
		assert.ok(populatedHtml.includes("Приживается"));
		assert.ok(populatedHtml.includes("Снятие швов"));
		assert.ok(populatedHtml.includes("Контрольный снимок"));
		assert.ok(populatedHtml.includes("isq-biological-dip-notice"));
		assert.ok(populatedHtml.includes("max-md:min-h-[44px]"));
		assert.ok(!/\sdisabled(?==|\s|>|\/)/i.test(populatedHtml));
		assert.ok(!/UUID|API|043\/у|804н|54-ФЗ/i.test(populatedHtml));

		const errorHtml = renderToString(
			React.createElement(PatientImplantPassportsView, {
				...baseProps,
				passportsError: "Не удалось загрузить паспорта имплантатов. Повторите попытку.",
			}),
		);
		assert.ok(errorHtml.includes("implant-passports-error"));
		assert.ok(errorHtml.includes("btn-retry-implant-passports"));

		const unboundHtml = renderToString(
			React.createElement(PatientImplantPassportsView, {
				...baseProps,
				patientId: "",
			}),
		);
		assert.ok(unboundHtml.includes("implant-passports-unbound-note"));
	});

	it("6. ChairsideSurgeryHubModal mounts PatientImplantPassportsPanel on passport tab", () => {
		const html = renderToString(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				patientId: PATIENT_UUID,
				patientName: "Тестовый Пациент",
				initialScenario: "implant",
				initialTab: "passport",
				initialTooth: 46,
			}),
		);
		assert.ok(html.includes("surgery-passport-content"));
		assert.ok(html.includes("implant-passport-card"));
		assert.ok(html.includes("patient-implant-passports-panel"));
	});
});
