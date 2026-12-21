/**
 * deadRoutesApiClientsBatch7.test.ts — Contract tests for Batch 7 wired clinic *Api.ts clients
 * (45 routes closed: KNOWN_DEAD_ROUTES 328 -> 283).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import { deleteAnesthesiaLogApi } from "../anesthesiaApi";
import { setupInitClinicApi } from "../authApi";
import {
	cancelOrReconcileSberbankPaymentApi,
	createAccountingAdjustmentNoteApi,
	createFiscalCorrectionReceiptApi,
	createFiscalPrescriptionCorrectionReceiptApi,
	createFiscalSelfCorrectionReceiptApi,
	createSberbankPaymentApi,
	fetchAccountingAdjustmentNotesApi,
	fetchFamilyGroupByIdApi,
	fetchSberbankOrderStatusApi,
	fetchShiftAcquiringReconciliationsApi,
	reconcileShiftAcquiringApi,
	recordShiftHandoverDiscrepancyApi,
	refundSbpQrPaymentApi,
	resolveAcquiringReconciliationItemApi,
	validateInvoicePlanApi,
	verifySbpPayloadApi,
} from "../cashboxApi";
import {
	fetchCampaignConsentsByPatientApi,
	fetchMissedCallsApi,
	renderCommunicationTemplateApi,
	saveTelephonyCallTranscriptApi,
	searchCommunicationPatientsApi,
} from "../communicationsApi";
import {
	downloadAttachmentBlobApi,
	fetchCisFiscalCodesApi,
	fetchDocumentByIdApi,
	upsertCisFiscalCodeApi,
} from "../documentsApi";
import { deleteClinicalRuleApi, updateClinicalRuleApi } from "../emrApi";
import { fetchAiRecognitionJobsApi } from "../imagingApi";
import {
	inviteRecallCandidateApi,
	savePatientPhotoProtocolApi,
} from "../patientsApi";
import { fetchScheduleAppointmentByIdApi } from "../scheduleApi";
import {
	consolidateMultiCurrencyApi,
	deleteHardwareDeviceApi,
	fetchClinicCurrencySettingsApi,
	fetchCurrencyExchangeSnapshotsApi,
	probeHardwareTcpDeviceApi,
	restoreClinicBackupApi,
	updateClinicCurrencySettingsApi,
	updateHardwareDeviceApi,
	upsertCurrencyExchangeSnapshotApi,
} from "../settingsApi";
import { ingestAuditEventsApi } from "../systemStatusApi";
import { fetchVisitPerioApi, saveVisitPerioApi } from "../visitApi";

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

describe("Batch 7 wired clinic *Api.ts clients (45 routes)", () => {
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

	function mockFetch(status: number, body: string, contentType = "application/json") {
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
			return new Response(body, {
				status,
				headers: { "Content-Type": contentType },
			});
		}) as typeof fetch;
	}

	function assertMutationAuth(req: CapturedRequest | undefined, expectedMethod: string) {
		assert.ok(req, "expected captured request");
		assert.equal(req.method, expectedMethod);
		assert.equal(req.headers.authorization, "Bearer staff-batch7-tok");
		assert.equal("x-dente-admin-secret" in req.headers, false);
		assert.match(req.headers["idempotency-key"] ?? "", UUID_RE);
	}

	function assertReadAuth(req: CapturedRequest | undefined) {
		assert.ok(req, "expected captured request");
		assert.equal(req.method, "GET");
		assert.equal(req.headers.authorization, "Bearer staff-batch7-tok");
		assert.equal("x-dente-admin-secret" in req.headers, false);
	}

	beforeEach(() => {
		calls = [];
		installStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-fallback-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-batch7-tok",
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

	it("wires clinical, anesthesia, emr, visit, schedule, imaging, auth, and audit routes", async () => {
		mockFetch(200, JSON.stringify({ success: true, deletedId: "log-1", storno: { carpulesReturned: 2 } }));
		const delAn = await deleteAnesthesiaLogApi("log/1", {
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(delAn.deletedId, "log-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/anesthesia/logs/log%2F1");
		assertMutationAuth(calls.at(-1), "DELETE");

		mockFetch(200, JSON.stringify({ id: "rule-1", title: "Правило" }));
		await updateClinicalRuleApi("rule-1", { title: "Правило" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/clinical/rules/rule-1");
		assertMutationAuth(calls.at(-1), "PATCH");

		mockFetch(200, JSON.stringify({ id: "rule-1", deleted: true }));
		await deleteClinicalRuleApi("rule-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/clinical/rules/rule-1");
		assertMutationAuth(calls.at(-1), "DELETE");

		mockFetch(200, JSON.stringify({ ok: true, success: true, visitId: "v-1", patientId: "p-1", data: {} }));
		await fetchVisitPerioApi("v-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/visits/v-1/perio");
		assertReadAuth(calls.at(-1));

		await saveVisitPerioApi("v-1", { teeth: [] });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/visits/v-1/perio");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ id: "app-1" }));
		await fetchScheduleAppointmentByIdApi("app-1");
		assert.equal(calls.at(-1)?.url, "/api/appointments/app-1");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify([{ id: "job-1" }]));
		const jobs = await fetchAiRecognitionJobsApi();
		assert.equal(jobs.length, 1);
		assert.equal(calls.at(-1)?.url, "/api/ai/recognition-jobs");
		assertReadAuth(calls.at(-1));

		mockFetch(201, JSON.stringify({ ok: true, clinicToken: "tok", organizationId: "org-1" }));
		const init = await setupInitClinicApi({
			clinicName: "Клиника Тест",
			email: "owner@test.local",
			password: "SyntheticPassword123!",
		});
		assert.equal(init.organizationId, "org-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/auth/setup/init");
		assert.equal("x-dente-admin-secret" in (calls.at(-1)?.headers ?? {}), false);
		assert.match(calls.at(-1)?.headers["idempotency-key"] ?? "", UUID_RE);

		mockFetch(201, JSON.stringify({ success: true, count: 1, insertedIds: ["ev-1"] }));
		const auditRes = await ingestAuditEventsApi([{ action: "TEST_EVENT" }]);
		assert.equal(auditRes.count, 1);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/audit/events");
		assertMutationAuth(calls.at(-1), "POST");

		// Fail-closed guards without HTTP calls
		const before = calls.length;
		await assert.rejects(() => deleteAnesthesiaLogApi("  "), HttpResponseError);
		await assert.rejects(() => fetchVisitPerioApi(""), HttpResponseError);
		await assert.rejects(() => fetchScheduleAppointmentByIdApi(" "), HttpResponseError);
		assert.equal(calls.length, before);
	});

	it("wires documents, attachments, settings, hardware, backup, and currency routes", async () => {
		mockFetch(200, JSON.stringify({ success: true, document: { id: "doc-1" } }));
		const doc = await fetchDocumentByIdApi("doc-1");
		assert.equal(doc.id, "doc-1");
		assert.equal(calls.at(-1)?.url, "/api/documents/doc-1");
		assertReadAuth(calls.at(-1));

		mockFetch(200, "binary-payload", "application/octet-stream");
		const dl = await downloadAttachmentBlobApi("att-1");
		assert.equal(dl.blob.size > 0, true);
		assert.equal(calls.at(-1)?.url, "/api/attachments/att-1/download");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ items: [{ id: "c-1" }] }));
		const codes = await fetchCisFiscalCodesApi({ countryCode: "RU" });
		assert.equal(codes.length, 1);
		assert.equal(calls.at(-1)?.url, "/api/documents/cis-fiscal-codes?countryCode=RU");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ item: { id: "c-1" } }));
		await upsertCisFiscalCodeApi({
			serviceCatalogItemId: "01945000-0000-7000-8000-000000000001",
			countryCode: "RU",
			fiscalCode: "A16.07.001",
		});
		assert.equal(calls.at(-1)?.url, "/api/documents/cis-fiscal-codes");
		assertMutationAuth(calls.at(-1), "PUT");

		mockFetch(200, JSON.stringify({ success: true, ip: "192.168.1.20", port: 9100, statusReport: {} }));
		await probeHardwareTcpDeviceApi({ ip: "192.168.1.20", port: 9100 });
		assert.equal(calls.at(-1)?.url, "/api/hardware/devices/probe-tcp?ip=192.168.1.20&port=9100");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ success: true, device: { id: "dev-1" } }));
		await updateHardwareDeviceApi("dev-1", { name: "Принтер" });
		assert.equal(calls.at(-1)?.url, "/api/hardware/devices/dev-1");
		assertMutationAuth(calls.at(-1), "PUT");

		mockFetch(200, JSON.stringify({ success: true, deletedId: "dev-1" }));
		await deleteHardwareDeviceApi("dev-1");
		assert.equal(calls.at(-1)?.url, "/api/hardware/devices/dev-1");
		assertMutationAuth(calls.at(-1), "DELETE");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				filename: "org_1_test.dentalbackup",
				format: "DENTETB2",
				restoredTables: 10,
				restoredRows: 100,
			}),
		);
		await restoreClinicBackupApi({ filename: "org_1_test.dentalbackup" });
		assert.equal(calls.at(-1)?.url, "/api/settings/backup/restore");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ baseCurrency: "RUB" }));
		await fetchClinicCurrencySettingsApi();
		assert.equal(calls.at(-1)?.url, "/api/settings/clinic/currency");
		assertReadAuth(calls.at(-1));

		await updateClinicCurrencySettingsApi({ baseCurrency: "RUB" });
		assert.equal(calls.at(-1)?.url, "/api/settings/clinic/currency");
		assertMutationAuth(calls.at(-1), "PUT");

		mockFetch(200, JSON.stringify({ snapshots: [] }));
		await fetchCurrencyExchangeSnapshotsApi();
		assert.equal(calls.at(-1)?.url, "/api/currency/exchange-snapshots");
		assertReadAuth(calls.at(-1));

		await upsertCurrencyExchangeSnapshotApi({ currency: "KZT", rate: "5.2" });
		assert.equal(calls.at(-1)?.url, "/api/currency/exchange-snapshots");
		assertMutationAuth(calls.at(-1), "POST");

		await consolidateMultiCurrencyApi({ targetCurrency: "RUB", amounts: [] });
		assert.equal(calls.at(-1)?.url, "/api/currency/consolidate");
		assertMutationAuth(calls.at(-1), "POST");
	});

	it("wires all 16 cashbox/fiscal/acquiring/sbp/sberbank plus 7 comms/patients routes and rejects errors", async () => {
		mockFetch(200, JSON.stringify({ success: true, data: { id: "fam-1" } }));
		await fetchFamilyGroupByIdApi("fam-1");
		assert.equal(calls.at(-1)?.url, "/api/finance/family/fam-1");
		assertReadAuth(calls.at(-1));

		await validateInvoicePlanApi({ items: [] });
		assert.equal(calls.at(-1)?.url, "/api/invoices/validate-plan");
		assertMutationAuth(calls.at(-1), "POST");

		await createFiscalCorrectionReceiptApi({ totalKopecks: 1000 });
		assert.equal(calls.at(-1)?.url, "/api/fiscal/correction");
		assertMutationAuth(calls.at(-1), "POST");

		await createFiscalSelfCorrectionReceiptApi({ totalKopecks: 1000 });
		assert.equal(calls.at(-1)?.url, "/api/fiscal/correction/self-calculation");
		assertMutationAuth(calls.at(-1), "POST");

		await createFiscalPrescriptionCorrectionReceiptApi({ totalKopecks: 1000 });
		assert.equal(calls.at(-1)?.url, "/api/fiscal/correction/prescription");
		assertMutationAuth(calls.at(-1), "POST");

		await fetchAccountingAdjustmentNotesApi({ limit: 10 });
		assert.equal(calls.at(-1)?.url, "/api/accounting/adjustment-notes?limit=10");
		assertReadAuth(calls.at(-1));

		await createAccountingAdjustmentNoteApi({ reason: "Сверка" });
		assert.equal(calls.at(-1)?.url, "/api/accounting/adjustment-notes");
		assertMutationAuth(calls.at(-1), "POST");

		await recordShiftHandoverDiscrepancyApi("shift-1", { differenceKopecks: 0 });
		assert.equal(calls.at(-1)?.url, "/api/cashbox/shifts/shift-1/handover-discrepancy");
		assertMutationAuth(calls.at(-1), "POST");

		await reconcileShiftAcquiringApi("shift-1", { provider: "sber" });
		assert.equal(calls.at(-1)?.url, "/api/cashbox/shifts/shift-1/acquiring-reconcile");
		assertMutationAuth(calls.at(-1), "POST");

		await fetchShiftAcquiringReconciliationsApi("shift-1");
		assert.equal(calls.at(-1)?.url, "/api/cashbox/shifts/shift-1/acquiring-reconciliations");
		assertReadAuth(calls.at(-1));

		await resolveAcquiringReconciliationItemApi("recon-1", "item-1", { resolution: "matched" });
		assert.equal(calls.at(-1)?.url, "/api/cashbox/acquiring-reconciliations/recon-1/items/item-1/resolve");
		assertMutationAuth(calls.at(-1), "PATCH");

		await verifySbpPayloadApi({ payload: "qr" });
		assert.equal(calls.at(-1)?.url, "/api/sbp/verify-payload");
		assertMutationAuth(calls.at(-1), "POST");

		await refundSbpQrPaymentApi("qr-1", { amountKopecks: 1000 });
		assert.equal(calls.at(-1)?.url, "/api/sbp/qr/qr-1/refund");
		assertMutationAuth(calls.at(-1), "POST");

		await fetchSberbankOrderStatusApi("ord-1");
		assert.equal(calls.at(-1)?.url, "/api/sberbank/status/ord-1");
		assertReadAuth(calls.at(-1));

		await createSberbankPaymentApi({ patientId: "p-1", amountKopecks: 1000 });
		assert.equal(calls.at(-1)?.url, "/api/sberbank/pay");
		assertMutationAuth(calls.at(-1), "POST");

		await cancelOrReconcileSberbankPaymentApi({ orderId: "ord-1" });
		assert.equal(calls.at(-1)?.url, "/api/sberbank/cancel-or-reconcile");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify([{ id: "p-1", fullName: "Тест Пациент" }]));
		await searchCommunicationPatientsApi("Тест");
		assert.equal(
			calls.at(-1)?.url,
			"http://127.0.0.1:5173/api/communications/patients/search?q=%D0%A2%D0%B5%D1%81%D1%82",
		);
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ success: true, patientId: "p-1", consents: [] }));
		await fetchCampaignConsentsByPatientApi("p-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/campaigns/consents/p-1");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ success: true, result: { text: "ok" } }));
		await renderCommunicationTemplateApi({ templateText: "Привет" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/templates/render");
		assertMutationAuth(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ items: [] }));
		await fetchMissedCallsApi({ limit: 5 });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telephony/missed-calls?limit=5");
		assertReadAuth(calls.at(-1));

		mockFetch(200, JSON.stringify({ ok: true }));
		await saveTelephonyCallTranscriptApi("call-1", { transcript: "Текст" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/telephony/calls/call-1/transcript");
		assertMutationAuth(calls.at(-1), "POST");

		await savePatientPhotoProtocolApi("p-1", { presetId: "express_6_slots", slots: {} });
		assert.equal(calls.at(-1)?.url, "/api/patients/p-1/photos");
		assertMutationAuth(calls.at(-1), "POST");

		await inviteRecallCandidateApi({ patientId: "p-1", channel: "sms", body: "Приглашаем" });
		assert.equal(calls.at(-1)?.url, "/api/patients/recall-candidates/invite");
		assertMutationAuth(calls.at(-1), "POST");

		// Reject HTTP 401, 403, 500 and broken JSON honestly
		mockFetch(401, JSON.stringify({ message: "Требуется вход" }));
		await assert.rejects(
			() => fetchSberbankOrderStatusApi("ord-1"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 401,
		);
		mockFetch(403, JSON.stringify({ message: "Нет прав" }));
		await assert.rejects(
			() => reconcileShiftAcquiringApi("shift-1", {}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
		mockFetch(500, JSON.stringify({ message: "Сбой" }));
		await assert.rejects(
			() => validateInvoicePlanApi({}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
		mockFetch(200, "{not-json");
		await assert.rejects(
			() => fetchFamilyGroupByIdApi("fam-1"),
			HttpResponseError,
		);
	});
});
