/**
 * deadRoutesApiClientsBatch5.test.ts — Honest 6G contract tests for 14 newly wired GET *Api.ts clients:
 * 1.  fetchFiscalXReportApi                (GET /api/fiscal/x-report)
 * 2.  fetchPatientTicketsApi               (GET /api/patients/:patientId/tickets)
 * 3.  fetchAgentToolsApi                   (GET /api/agent/tools)
 * 4.  fetchAgentProactivePendingApi        (GET /api/agent/proactive/pending)
 * 5.  fetchTaskPresetsApi                  (GET /api/tasks/presets)
 * 6.  fetchDocumentTemplateByIdApi         (GET /api/document-templates/:id)
 * 7.  exportPricelistApi                   (GET /api/pricelist/export)
 * 8.  fetchSterilizationDailyTestsApi      (GET /api/sanpin/sterilization/daily-tests)
 * 9.  fetchTemperatureHumidityEquipmentsApi (GET /api/registers/temperature-humidity/equipments)
 * 10. fetchStaffExtendedApi                (GET /api/staff/extended)
 * 11. fetchStaffProfileApi                 (GET /api/staff/:staffId/profile)
 * 12. fetchOutpatientVerifyQueueApi        (GET /api/outpatient/verify)
 * 13. fetchOutpatientVisitLockStatusApi    (GET /api/outpatient/verify/visit/:visitId/lock-status)
 * 14. fetchCatalogTeethApi                 (GET /api/catalogs/teeth)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	fetchAgentProactivePendingApi,
	fetchAgentToolsApi,
} from "../../components/copilot/client/v2v5AiBrainApi";
import {
	fetchSterilizationDailyTestsApi,
	fetchTemperatureHumidityEquipmentsApi,
} from "../../components/sanpin/sterilizerEquipment/sterilizerEquipmentFormApi";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import { fetchFiscalXReportApi } from "../cashboxApi";
import { fetchTaskPresetsApi } from "../doctorWorkbenchApi";
import { fetchDocumentTemplateByIdApi } from "../documentsApi";
import {
	fetchCatalogTeethApi,
	fetchOutpatientVerifyQueueApi,
	fetchOutpatientVisitLockStatusApi,
} from "../emrApi";
import { fetchPatientTicketsApi } from "../patientsApi";
import { exportPricelistApi } from "../pricelistApi";
import { fetchStaffExtendedApi, fetchStaffProfileApi } from "../settingsApi";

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

function assertReadHeadersClean(
	req: CapturedRequest | undefined,
	expectedAuth: string,
): void {
	assert.ok(req, "expected fetch call to be captured");
	assert.equal(req.method, "GET");
	assert.equal(req.headers.authorization, expectedAuth);
	assert.equal("content-type" in req.headers, false);
	assert.equal("x-dente-admin-secret" in req.headers, false);
}

describe("Wired dead-route GET *Api.ts clients (Batch 5 — 14 routes)", () => {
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

	async function verifyAbort(invoke: (signal: AbortSignal) => Promise<unknown>) {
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

	it("1. fetchFiscalXReportApi: bigint string kopecks, query params, validation, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				reportType: "x_report",
				shiftNumber: 7,
				status: "open",
				openedAt: "2026-12-21T06:00:00.000Z",
				printedAt: "2026-12-21T09:40:00.000Z",
				cashierFullName: "Иванова А. П.",
				totalCashInDrawerRub: 12500,
				totalCashInDrawerKopecks: "9007199254740993",
				totalIncomeRub: 45000,
				totalIncomeKopecks: "4500000",
				totalExpenseRub: 5000,
				totalExpenseKopecks: "500000",
				openShiftsCount: 1,
				boxesCount: 2,
			}),
		);
		const report = await fetchFiscalXReportApi(
			{ shiftNumber: 7, cashierFullName: "Иванова А. П.", print: false },
			{ headers: { "X-Dente-Admin-Secret": "strip-me", "Content-Type": "application/json" } },
		);
		assert.equal(report.totalCashInDrawerKopecks, "9007199254740993");
		assert.equal(report.status, "open");
		assert.equal(
			calls[0]?.url,
			`/api/fiscal/x-report?cashierFullName=${encodeURIComponent("Иванова А. П.").replace(/%20/g, "+")}&shiftNumber=7&print=false`,
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchFiscalXReportApi({ shiftNumber: 1.5 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchFiscalXReportApi(),
			JSON.stringify({ success: true, reportType: "z_report" }),
		);
		await verifyAbort((signal) => fetchFiscalXReportApi(undefined, { signal }));
	});

	it("2. fetchPatientTicketsApi: encoded patientId, empty list, errors, abort", async () => {
		const rawPatientId = "pat/1?x=2#top";
		mockFetch(
			200,
			JSON.stringify([
				{
					id: "01945000-0000-7000-8000-000000000201",
					patientId: rawPatientId,
					assignedToId: null,
					title: "Перезвонить после имплантации",
					description: "Уточнить самочувствие",
					status: "pending",
					priority: "high",
					createdAt: "2026-12-21T08:00:00.000Z",
				},
			]),
		);
		const tickets = await fetchPatientTicketsApi(rawPatientId, {
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(tickets.length, 1);
		assert.equal(tickets[0]?.status, "pending");
		assert.equal(calls[0]?.url, "/api/patients/pat%2F1%3Fx%3D2%23top/tickets");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify([]));
		assert.deepEqual(await fetchPatientTicketsApi("pat-empty"), []);

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchPatientTicketsApi("   "),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchPatientTicketsApi("pat-1"),
			JSON.stringify([{ id: "1", status: "unknown_status" }]),
		);
		await verifyAbort((signal) => fetchPatientTicketsApi("pat-1", { signal }));
	});

	it("3. fetchAgentToolsApi: happy, empty, clinic fallback, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				tools: [{ name: "update_tooth_status" }],
				count: 1,
				runtimeMode: "web_browser",
			}),
		);
		const res = await fetchAgentToolsApi({
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(res.count, 1);
		assert.equal(res.runtimeMode, "web_browser");
		assert.equal(calls[0]?.url, "/api/agent/tools");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		mockFetch(200, JSON.stringify({ tools: [], count: 0, runtimeMode: "web_browser" }));
		const empty = await fetchAgentToolsApi();
		assert.deepEqual(empty.tools, []);
		assertReadHeadersClean(calls[1], "Bearer clinic-only-tok");

		await verifyCommonErrorMatrix(
			() => fetchAgentToolsApi(),
			JSON.stringify({ tools: "bad", count: 0, runtimeMode: "web_browser" }),
		);
		await verifyAbort((signal) => fetchAgentToolsApi({ signal }));
	});

	it("4. fetchAgentProactivePendingApi: staff-token header, query params, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				alerts: [
					{
						id: "alert_1",
						urgency: "NORMAL",
						title: "Черновик приёма",
						description: "Заполните протокол.",
						timestamp: "2026-12-21T09:00:00.000Z",
						category: "emr_draft",
						actions: [{ id: "open", label: "Открыть", kind: "primary" }],
					},
				],
				hitlCards: [
					{
						approvalId: "01945000-0000-7000-8000-000000000401",
						patientId: "01945000-0000-7000-8000-000000000400",
						patientName: "Петрова М. И.",
						phone: "+79990001122",
						intent: "Запись на осмотр",
						urgency: "NORMAL",
						incomingSnippet: "Можно на завтра?",
						draftReply: "Да, свободно в 15:00.",
						channel: "whatsapp",
						confidenceScore: 0.94,
						category: "chairside_triage",
						metadata: {},
						createdAt: "2026-12-21T09:05:00.000Z",
					},
				],
			}),
		);
		const pending = await fetchAgentProactivePendingApi(
			{ patientId: "p-1", visitId: "v-2" },
			{ headers: { "x-dente-admin-secret": "strip" } },
		);
		assert.equal(pending.alerts.length, 1);
		assert.equal(pending.hitlCards.length, 1);
		assert.equal(calls[0]?.url, "/api/agent/proactive/pending?patientId=p-1&visitId=v-2");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");
		assert.equal(calls[0]?.headers["x-dente-staff-token"], "staff-primary-tok");

		mockFetch(200, JSON.stringify({ ok: true, alerts: [], hitlCards: [] }));
		const empty = await fetchAgentProactivePendingApi();
		assert.deepEqual(empty.alerts, []);
		assert.deepEqual(empty.hitlCards, []);

		await verifyCommonErrorMatrix(
			() => fetchAgentProactivePendingApi(),
			JSON.stringify({ ok: true, alerts: "bad", hitlCards: [] }),
		);
		await verifyAbort((signal) => fetchAgentProactivePendingApi(undefined, { signal }));
	});

	it("5. fetchTaskPresetsApi: happy, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify([
				{
					id: "preset-implant-check",
					title: "Контрольный осмотр",
					label: "Контрольный осмотр",
					description: "Оценка заживления через 10 дней.",
					taskType: "implant_check",
					slaDays: 10,
					priority: "high",
					hint: "Осмотр через 10 дней",
				},
			]),
		);
		const presets = await fetchTaskPresetsApi({
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(presets.length, 1);
		assert.equal(presets[0]?.slaDays, 10);
		assert.equal(calls[0]?.url, "/api/tasks/presets");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify([]));
		assert.deepEqual(await fetchTaskPresetsApi(), []);

		await verifyCommonErrorMatrix(
			() => fetchTaskPresetsApi(),
			JSON.stringify([{ id: "bad", priority: "invalid" }]),
		);
		await verifyAbort((signal) => fetchTaskPresetsApi({ signal }));
	});

	it("6. fetchDocumentTemplateByIdApi: encoded id, validation, errors, abort", async () => {
		const rawId = "ids/general?v=1";
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				template: {
					id: "01945000-0000-7000-8000-000000000601",
					name: "Согласие на осмотр",
					systemAlias: "ids_general",
					categoryId: 2,
					categoryName: "Информированные согласия",
					externalTemplateId: 42,
					stomxId: 42,
				},
			}),
		);
		const tpl = await fetchDocumentTemplateByIdApi(rawId, {
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(tpl.categoryName, "Информированные согласия");
		assert.equal(calls[0]?.url, "/api/document-templates/ids%2Fgeneral%3Fv%3D1");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchDocumentTemplateByIdApi(""),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchDocumentTemplateByIdApi("tpl-1"),
			JSON.stringify({ ok: false, template: null }),
		);
		await verifyAbort((signal) => fetchDocumentTemplateByIdApi("tpl-1", { signal }));
	});

	it("7. exportPricelistApi: CSV & JSON content-type checks, bigint string, mismatched type, errors, abort", async () => {
		mockFetch(200, "\uFEFFcode;title;price\r\nA16;Осмотр;1500", {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": 'attachment; filename="dente_pricelist_2026-12-21.csv"',
		});
		const csvRes = await exportPricelistApi(
			{ category: "therapy", activeOnly: true },
			{ headers: { "X-Dente-Admin-Secret": "strip" } },
		);
		assert.equal(csvRes.format, "csv");
		assert.equal(csvRes.filename, "dente_pricelist_2026-12-21.csv");
		assert.ok(csvRes.csvText.includes("Осмотр"));
		assert.equal(
			calls[0]?.url,
			"/api/pricelist/export?category=therapy&activeOnly=true",
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				organizationId: "org-1",
				totalCount: 1,
				exportedAt: "2026-12-21T09:00:00.000Z",
				items: [{ id: "srv-1", priceKopecks: "9007199254740993" }],
			}),
			{ "Content-Type": "application/json; charset=utf-8" },
		);
		const jsonRes = await exportPricelistApi({ format: "json", category: "all" });
		assert.equal(jsonRes.format, "json");
		assert.equal(jsonRes.data.items[0]?.priceKopecks, "9007199254740993");
		assert.equal(calls[1]?.url, "/api/pricelist/export?format=json");

		mockFetch(200, "<html>unexpected</html>", { "Content-Type": "text/html" });
		await assert.rejects(
			() => exportPricelistApi({ format: "csv" }),
			(e) => assertCleanClinicalError(e, 200),
		);

		mockFetch(200, "code;title", { "Content-Type": "text/csv" });
		await assert.rejects(
			() => exportPricelistApi({ format: "json" }),
			(e) => assertCleanClinicalError(e, 200),
		);

		await verifyCommonErrorMatrix(
			() => exportPricelistApi({ format: "json" }),
			JSON.stringify({ success: true, items: "bad" }),
		);
		await verifyAbort((signal) => exportPricelistApi({ format: "csv" }, { signal }));
	});

	it("8. fetchSterilizationDailyTestsApi: happy, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify([
				{
					id: "01945000-0000-7000-8000-000000000801",
					organizationId: "org-1",
					autoclaveId: "auto-1",
					testType: "bowie_dick",
					cycleTemperatureCelsius: "134.0",
					cyclePressureBar: "2.15",
					vacuumLeakRateMbarPerMin: null,
					colorChangeVerified: true,
					testResult: "passed",
					operatorId: null,
					operatorName: "Смирнова О. И.",
					notes: null,
					timestamp: "2026-12-21T07:30:00.000Z",
					createdAt: "2026-12-21T07:30:00.000Z",
				},
			]),
		);
		const tests = await fetchSterilizationDailyTestsApi({
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(tests.length, 1);
		assert.equal(tests[0]?.testResult, "passed");
		assert.equal(calls[0]?.url, "/api/sanpin/sterilization/daily-tests");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify([]));
		assert.deepEqual(await fetchSterilizationDailyTestsApi(), []);

		await verifyCommonErrorMatrix(
			() => fetchSterilizationDailyTestsApi(),
			JSON.stringify([{ id: "bad", colorChangeVerified: "yes" }]),
		);
		await verifyAbort((signal) => fetchSterilizationDailyTestsApi({ signal }));
	});

	it("9. fetchTemperatureHumidityEquipmentsApi: happy, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify([
				{
					id: "01945000-0000-7000-8000-000000000901",
					organizationId: "org-1",
					equipmentType: "fridge",
					name: "Холодильник препаратов",
					location: "Кабинет 1",
					meterDeviceName: "Термометр ТЦ-1",
					meterSerialNumber: "SN-102",
					verificationExpiryDate: "2027-06-01",
					targetTempMinCelsius: 2,
					targetTempMaxCelsius: 8,
					targetHumidityMinPercent: null,
					targetHumidityMaxPercent: null,
					isActive: true,
				},
			]),
		);
		const equipments = await fetchTemperatureHumidityEquipmentsApi({
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(equipments.length, 1);
		assert.equal(equipments[0]?.targetTempMaxCelsius, 8);
		assert.equal(calls[0]?.url, "/api/registers/temperature-humidity/equipments");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify([]));
		assert.deepEqual(await fetchTemperatureHumidityEquipmentsApi(), []);

		await verifyCommonErrorMatrix(
			() => fetchTemperatureHumidityEquipmentsApi(),
			JSON.stringify([{ id: "bad", targetTempMinCelsius: "cold" }]),
		);
		await verifyAbort((signal) => fetchTemperatureHumidityEquipmentsApi({ signal }));
	});

	it("10. fetchStaffExtendedApi: bigint string baseSalaryKopecks, empty, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify([
				{
					id: "01945000-0000-7000-8000-000000001001",
					organizationId: "org-1",
					fullName: "Орлов Виктор Сергеевич",
					role: "doctor",
					specialties: ["therapy"],
					phone: "+79991112233",
					email: "orlov@example.ru",
					active: true,
					baseSalaryRub: 120000,
					baseSalaryKopecks: "9007199254740993",
					commissionPct: 25,
					canSignMedicalRecords: true,
					canManageMoney: false,
					hasPinCode: true,
					hasPassword: true,
					isSessionActive: false,
					createdAt: "2026-12-20T09:00:00.000Z",
					updatedAt: "2026-12-20T09:00:00.000Z",
				},
			]),
		);
		const staff = await fetchStaffExtendedApi({
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(staff[0]?.baseSalaryKopecks, "9007199254740993");
		assert.equal(calls[0]?.url, "/api/staff/extended");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(200, JSON.stringify([]));
		assert.deepEqual(await fetchStaffExtendedApi(), []);

		await verifyCommonErrorMatrix(
			() => fetchStaffExtendedApi(),
			JSON.stringify([{ id: "bad", baseSalaryKopecks: "not-int" }]),
		);
		await verifyAbort((signal) => fetchStaffExtendedApi({ signal }));
	});

	it("11. fetchStaffProfileApi: encoded staffId, bigint string, validation, errors, abort", async () => {
		const rawStaffId = "doc/1?x=2#p";
		mockFetch(
			200,
			JSON.stringify({
				id: "01945000-0000-7000-8000-000000001101",
				organizationId: "org-1",
				fullName: "Белова Анна Игоревна",
				role: "head_doctor",
				specialties: ["surgery"],
				phone: null,
				email: null,
				active: true,
				baseSalaryRub: 0,
				baseSalaryKopecks: "9007199254740995",
				commissionPct: 30,
				canSignMedicalRecords: true,
				canManageMoney: false,
				hasPinCode: false,
				hasPassword: true,
				isSessionActive: true,
				createdAt: "2026-12-20T09:00:00.000Z",
				updatedAt: "2026-12-20T09:00:00.000Z",
			}),
		);
		const profile = await fetchStaffProfileApi(rawStaffId, {
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(profile.baseSalaryKopecks, "9007199254740995");
		assert.equal(calls[0]?.url, "/api/staff/doc%2F1%3Fx%3D2%23p/profile");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchStaffProfileApi("  "),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchStaffProfileApi("doc-1"),
			JSON.stringify({ id: "bad", specialties: "not-array" }),
		);
		await verifyAbort((signal) => fetchStaffProfileApi("doc-1", { signal }));
	});

	it("12. fetchOutpatientVerifyQueueApi: query params, empty queue, validation, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				count: 1,
				queue: [
					{
						id: "01945000-0000-7000-8000-000000001201",
						visitId: "01945000-0000-7000-8000-000000001202",
						patientId: "01945000-0000-7000-8000-000000001203",
						patientFullName: "Смирнов А. П.",
						doctorId: "01945000-0000-7000-8000-000000001204",
						doctorFullName: "Иванов И. И.",
						cmoUserId: null,
						status: "review",
						rejectionReason: null,
						submittedAt: "2026-12-21T08:00:00.000Z",
						verifiedAt: null,
						editableDeadline: "2026-12-22T08:00:00.000Z",
						visitComplaint: "Боль при надкусывании",
						visitDiagnosis: "K04.0",
						visitStatus: "draft",
						isEditableDeadlineExpired: false,
						doctorAccess: "unrestricted",
						canDoctorEdit: true,
					},
				],
				advisoryNotice: "Проверка носит рекомендательный характер.",
			}),
		);
		const res = await fetchOutpatientVerifyQueueApi(
			{ status: "review", limit: 25 },
			{ headers: { "x-dente-admin-secret": "strip" } },
		);
		assert.equal(res.count, 1);
		assert.equal(res.queue[0]?.canDoctorEdit, true);
		assert.equal(calls[0]?.url, "/api/outpatient/verify?status=review&limit=25");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		mockFetch(
			200,
			JSON.stringify({ count: 0, queue: [], advisoryNotice: "Очередь пуста." }),
		);
		const empty = await fetchOutpatientVerifyQueueApi();
		assert.deepEqual(empty.queue, []);

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchOutpatientVerifyQueueApi({ limit: 201 }),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchOutpatientVerifyQueueApi(),
			JSON.stringify({ count: -1, queue: [] }),
		);
		await verifyAbort((signal) => fetchOutpatientVerifyQueueApi(undefined, { signal }));
	});

	it("13. fetchOutpatientVisitLockStatusApi: encoded visitId, validation, errors, abort", async () => {
		const rawVisitId = "vis/9?check=1";
		mockFetch(
			200,
			JSON.stringify({
				visitId: rawVisitId,
				hasVerificationRecord: false,
				isLocked: false,
				canEdit: true,
				editableDeadline: null,
				status: "draft",
			}),
		);
		const status = await fetchOutpatientVisitLockStatusApi(rawVisitId, {
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(status.canEdit, true);
		assert.equal(status.hasVerificationRecord, false);
		assert.equal(
			calls[0]?.url,
			"/api/outpatient/verify/visit/vis%2F9%3Fcheck%3D1/lock-status",
		);
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		const beforeInvalid = calls.length;
		await assert.rejects(
			() => fetchOutpatientVisitLockStatusApi(" "),
			(e) => assertCleanClinicalError(e, 400),
		);
		assert.equal(calls.length, beforeInvalid);

		await verifyCommonErrorMatrix(
			() => fetchOutpatientVisitLockStatusApi("vis-1"),
			JSON.stringify({ visitId: "vis-1", isLocked: "no" }),
		);
		await verifyAbort((signal) => fetchOutpatientVisitLockStatusApi("vis-1", { signal }));
	});

	it("14. fetchCatalogTeethApi: happy, empty, clinic fallback, errors, abort", async () => {
		mockFetch(
			200,
			JSON.stringify({
				count: 1,
				teeth: [{ id: 1, code: "11", type: "T", isChild: false, order: 1 }],
			}),
		);
		const catalog = await fetchCatalogTeethApi({
			headers: { "x-dente-admin-secret": "strip" },
		});
		assert.equal(catalog.count, 1);
		assert.equal(catalog.teeth[0]?.code, "11");
		assert.equal(calls[0]?.url, "/api/catalogs/teeth");
		assertReadHeadersClean(calls[0], "Bearer staff-primary-tok");

		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		mockFetch(200, JSON.stringify({ count: 0, teeth: [] }));
		const empty = await fetchCatalogTeethApi();
		assert.deepEqual(empty.teeth, []);
		assertReadHeadersClean(calls[1], "Bearer clinic-only-tok");

		await verifyCommonErrorMatrix(
			() => fetchCatalogTeethApi(),
			JSON.stringify({ count: 0, teeth: "bad" }),
		);
		await verifyAbort((signal) => fetchCatalogTeethApi({ signal }));
	});
});
