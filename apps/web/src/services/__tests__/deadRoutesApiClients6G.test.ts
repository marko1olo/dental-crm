/**
 * deadRoutesApiClients6G.test.ts — Honest 6G contract tests for newly wired *Api.ts clients:
 * 1. updateFamilyGroup (PUT /api/finance/family/:id)
 * 2. deleteFamilyGroup (DELETE /api/finance/family/:id)
 * 3. exportPatientsStream (GET /api/export/patients)
 * 4. exportLeadsStream (GET /api/export/leads)
 * 5. fetchFinanceReconciliationIntegrity (GET /api/finance/reconciliation/integrity)
 * 6. fetchBotRuntimeStatus (GET /api/bots/:botId/status)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isUuidV7 } from "@dental/shared";
import {
	HttpResponseError,
	parseContentDispositionFilename,
} from "../../lib/apiResponseHandler";
import { fetchFinanceReconciliationIntegrity } from "../../lib/managerialPnlApi";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import { fetchBotRuntimeStatus } from "../communicationsApi";
import { exportLeadsStream } from "../marketingApi";
import {
	deleteFamilyGroup,
	exportPatientsStream,
	updateFamilyGroup,
} from "../patientsApi";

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
	readonly body: string | null;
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

describe("Wired dead-route *Api.ts clients (6G)", () => {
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
				location: { origin: "http://127.0.0.1:5173", protocol: "http:", hostname: "127.0.0.1" },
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
				body: typeof init?.body === "string" ? init.body : null,
			});
			return new Response(bodyText, { status, headers });
		}) as typeof fetch;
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

	it("1. updateFamilyGroup: PUT contract, strict body, UUIDv7 Idempotency-Key, auth fallback, and error paths", async () => {
		const groupId = "01945000-0000-7000-8000-000000000001";
		mockFetch(
			200,
			JSON.stringify({
				id: groupId,
				name: "Семья Ивановых",
				headPatientId: "01945000-0000-7000-8000-000000000002",
				balance: "15000.00",
				balanceKopecks: "1500000",
			}),
		);

		const updated = await updateFamilyGroup(groupId, {
			name: "  Семья Ивановых  ",
			headPatientId: undefined,
		});
		assert.equal(updated.id, groupId);
		assert.equal(updated.name, "Семья Ивановых");
		assert.equal(calls[0]?.url, `/api/finance/family/${groupId}`);
		assert.equal(calls[0]?.method, "PUT");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""), true);
		assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { name: "Семья Ивановых" });

		// Fallback to clinicToken when staffToken is absent & preserve custom Idempotency-Key
		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		const explicitKey = "01945000-0000-7000-8000-000000000099";
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				data: { id: groupId, name: "Новое имя" },
			}),
		);
		const wrapped = await updateFamilyGroup(
			groupId,
			{ name: "Новое имя" },
			{ idempotencyKey: explicitKey, headers: { "x-dente-admin-secret": "leak" } },
		);
		assert.equal(wrapped.name, "Новое имя");
		assert.equal(calls[1]?.headers.authorization, "Bearer clinic-only-tok");
		assert.equal(calls[1]?.headers["idempotency-key"], explicitKey);
		assert.equal("x-dente-admin-secret" in (calls[1]?.headers ?? {}), false);

		// Negative: 403, 500, broken JSON, schema mismatch
		mockFetch(403, JSON.stringify({ error: "Forbidden", message: "Пациент не найден в клинике" }));
		await assert.rejects(
			() => updateFamilyGroup(groupId, { name: "Тест" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);

		mockFetch(500, JSON.stringify({ message: "Сбой базы" }));
		await assert.rejects(
			() => updateFamilyGroup(groupId, { name: "Тест" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);

		mockFetch(200, "{broken-json");
		await assert.rejects(
			() => updateFamilyGroup(groupId, { name: "Тест" }),
			(err: unknown) => err instanceof HttpResponseError,
		);

		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(
			() => updateFamilyGroup(groupId, { name: "Тест" }),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("2. deleteFamilyGroup: DELETE contract, UUIDv7 Idempotency-Key, 409 non-empty wallet, 403, 500, malformed JSON", async () => {
		const groupId = "01945000-0000-7000-8000-000000000010";
		mockFetch(200, JSON.stringify({ success: true }));

		const res = await deleteFamilyGroup(groupId);
		assert.deepEqual(res, { success: true });
		assert.equal(calls[0]?.url, `/api/finance/family/${groupId}`);
		assert.equal(calls[0]?.method, "DELETE");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal("content-type" in (calls[0]?.headers ?? {}), false);
		assert.equal(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""), true);

		mockFetch(
			409,
			JSON.stringify({
				error: "FamilyWalletNotEmpty",
				message: "На кошельке 100.00 ₽. Удалить нельзя.",
			}),
		);
		await assert.rejects(
			() => deleteFamilyGroup(groupId),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 409 &&
				err.message.includes("100.00 ₽"),
		);

		mockFetch(403, JSON.stringify({ message: "Нет прав" }));
		await assert.rejects(
			() => deleteFamilyGroup(groupId),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);

		mockFetch(500, JSON.stringify({ message: "Не удалось удалить семейную группу — данные сохранены" }));
		await assert.rejects(
			() => deleteFamilyGroup(groupId),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);

		mockFetch(200, "{not-valid");
		await assert.rejects(
			() => deleteFamilyGroup(groupId),
			(err: unknown) => err instanceof HttpResponseError,
		);

		mockFetch(200, JSON.stringify({ success: false }));
		await assert.rejects(
			() => deleteFamilyGroup(groupId),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("3. exportPatientsStream: streams CSV/PDF with Content-Disposition + DLP header, translates 413/403/500 cleanly", async () => {
		mockFetch(200, "\uFEFFid,fullName\n1,Иванов", {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": 'attachment; filename="patients-export-org1.csv"',
			"X-Dlp-Export-Sha256": "abc123",
		});

		const csvExport = await exportPatientsStream("csv", {
			approvalToken: "dlp-tok-1",
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(calls[0]?.url, "/api/export/patients?format=csv");
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal(calls[0]?.headers["x-dlp-export-approval"], "dlp-tok-1");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal(csvExport.filename, "patients-export-org1.csv");
		assert.equal(csvExport.dlpSha256, "abc123");
		assert.ok(csvExport.stream);
		assert.equal((await csvExport.response.text()).includes("Иванов"), true);

		// RFC 5987 UTF-8 filename parsing
		assert.equal(
			parseContentDispositionFilename(
				`attachment; filename="fallback.zip"; filename*=UTF-8''${encodeURIComponent("выгрузка-пациентов.csv")}`,
				"default.csv",
			),
			"выгрузка-пациентов.csv",
		);

		// 413 ExportTooLarge with maxRows -> friendly Russian text without raw HTTP/413/SQL
		mockFetch(
			413,
			JSON.stringify({
				error: "ExportTooLarge",
				maxRows: 250,
				message: "Выгрузка в PDF ограничена 250 записями.",
			}),
		);
		await assert.rejects(
			() => exportPatientsStream("pdf"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 413 &&
				err.code === "ExportTooLarge" &&
				err.message.includes("250") &&
				!/413|HTTP|SQL/i.test(err.message),
		);

		// 413 without maxRows
		mockFetch(413, JSON.stringify({ error: "ExportTooLarge" }));
		await assert.rejects(
			() => exportPatientsStream("pdf"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 413 &&
				!/413|HTTP|SQL/i.test(err.message),
		);

		// 403 & 500
		mockFetch(403, JSON.stringify({ error: "PermissionDenied" }));
		await assert.rejects(
			() => exportPatientsStream("json"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				!/403|HTTP|SQL/i.test(err.message),
		);

		mockFetch(500, JSON.stringify({ error: "InternalServerError" }));
		await assert.rejects(
			() => exportPatientsStream("csv"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				!/500|HTTP|SQL/i.test(err.message),
		);
	});

	it("4. exportLeadsStream: GET /api/export/leads, strips admin secret, handles 413/403/500 cleanly", async () => {
		mockFetch(200, '{"success":true,"data":[{"id":"l1"}]}', {
			"Content-Type": "application/json; charset=utf-8",
			"Content-Disposition": 'attachment; filename="leads-export-org1.json"',
		});

		const leadsRes = await exportLeadsStream("json", {
			extraHeaders: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(calls[0]?.url, "http://127.0.0.1:5173/api/export/leads?format=json");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal(leadsRes.filename, "leads-export-org1.json");
		assert.equal(leadsRes.contentType, "application/json; charset=utf-8");

		mockFetch(413, JSON.stringify({ error: "ExportTooLarge" }));
		await assert.rejects(
			() => exportLeadsStream("csv"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 413 &&
				!/413|HTTP|SQL/i.test(err.message),
		);

		mockFetch(403, JSON.stringify({ message: "Недостаточно прав для выгрузки лидов." }));
		await assert.rejects(
			() => exportLeadsStream("csv"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);

		mockFetch(500, "<html>500 Error</html>");
		await assert.rejects(
			() => exportLeadsStream("csv"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				!/500|HTTP|SQL/i.test(err.message),
		);
	});

	it("5. fetchFinanceReconciliationIntegrity: unwraps { data }, validates report, rejects 403/500/bad JSON", async () => {
		mockFetch(
			200,
			JSON.stringify({
				data: {
					ok: false,
					organizationId: "org-1",
					checkedAt: "2026-12-20T10:00:00.000Z",
					checksExecuted: ["cashboxes_vs_operations"],
					discrepancies: [
						{
							code: "CASHBOX_BALANCE_MISMATCH",
							severity: "critical",
							entityType: "cash_box",
							entityId: "box-1",
							expectedKopecks: 10000,
							actualKopecks: 9000,
							deltaKopecks: -1000,
							message: "Расхождение остатка кассы",
						},
					],
				},
			}),
		);

		const report = await fetchFinanceReconciliationIntegrity({
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(calls[0]?.url, "/api/finance/reconciliation/integrity");
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal(report.ok, false);
		assert.equal(report.discrepancies.length, 1);
		assert.equal(report.discrepancies[0]?.deltaKopecks, -1000);

		mockFetch(403, JSON.stringify({ message: "Нет прав на проверку учёта" }));
		await assert.rejects(
			() => fetchFinanceReconciliationIntegrity(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);

		mockFetch(500, JSON.stringify({ message: "Внутренняя ошибка" }));
		await assert.rejects(
			() => fetchFinanceReconciliationIntegrity(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);

		mockFetch(200, "{broken");
		await assert.rejects(
			() => fetchFinanceReconciliationIntegrity(),
			(err: unknown) => err instanceof HttpResponseError,
		);

		mockFetch(200, JSON.stringify({ data: { ok: "yes" } }));
		await assert.rejects(
			() => fetchFinanceReconciliationIntegrity(),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("6. fetchBotRuntimeStatus: GET encoded botId, validates inactive & running, rejects 403/500/bad JSON", async () => {
		const botId = "telegram:org-1:default";
		mockFetch(
			200,
			JSON.stringify({
				botId,
				channel: "telegram",
				organizationId: "org-1",
				isActive: false,
				status: "inactive",
				metrics: {
					totalMessages: 0,
					successMessages: 0,
					failedMessages: 0,
					rateLimitedMessages: 0,
					avgLatencyMs: 0,
					lastLatencyMs: 0,
				},
				memoryEstimatedKb: 2.5,
			}),
		);

		const inactive = await fetchBotRuntimeStatus(botId);
		assert.equal(calls[0]?.url, "http://127.0.0.1:5173/api/bots/telegram%3Aorg-1%3Adefault/status");
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.equal(inactive.status, "inactive");
		assert.equal(inactive.isActive, false);

		mockFetch(
			200,
			JSON.stringify({
				botId,
				channel: "telegram",
				organizationId: "org-1",
				isActive: true,
				status: "running",
				enabledPlugins: ["online_booking"],
				registeredAt: "2026-12-20T08:00:00.000Z",
				lastActiveAt: null,
				lastError: null,
				metrics: {
					totalMessages: 12,
					successMessages: 11,
					failedMessages: 1,
					rateLimitedMessages: 0,
					avgLatencyMs: 42,
					lastLatencyMs: 30,
				},
				memoryEstimatedKb: 2.5,
			}),
		);
		const running = await fetchBotRuntimeStatus(botId);
		assert.equal(running.status, "running");
		assert.equal(running.metrics.totalMessages, 12);

		mockFetch(403, JSON.stringify({ error: "AccessDenied" }));
		await assert.rejects(
			() => fetchBotRuntimeStatus("telegram:other-org:default"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.message.includes("другой организации"),
		);

		mockFetch(500, JSON.stringify({ message: "Ошибка" }));
		await assert.rejects(
			() => fetchBotRuntimeStatus(botId),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);

		mockFetch(200, "{broken");
		await assert.rejects(
			() => fetchBotRuntimeStatus(botId),
			(err: unknown) => err instanceof HttpResponseError,
		);

		mockFetch(200, JSON.stringify({ botId, status: "unknown" }));
		await assert.rejects(
			() => fetchBotRuntimeStatus(botId),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});
});
