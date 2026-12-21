/**
 * deadRoutesApiClientsBatch6.test.ts — Contract tests for newly wired lab mutations
 * and core clinic *Api.ts clients (Batch 6: 45 routes closed, 374 -> 329).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	createSterilizationDailyTestApi,
	generateSterilizationBarcodeApi,
	linkSterilizationToVisitApi,
	scanSterilizationBarcodeApi,
	unsealSterilizationPackageApi,
} from "../../components/sanpin/sterilizerEquipment/sterilizerEquipmentFormApi";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import {
	debitPatientAdvanceApi,
	retryTransactionFiscalizeApi,
	updateCashBoxApi,
} from "../cashboxApi";
import {
	fetchCommunicationChatLockStatusApi,
	heartbeatCommunicationChatLockApi,
	lockCommunicationChatApi,
	markStaffChatChannelReadApi,
	unlockCommunicationChatApi,
} from "../communicationsApi";
import {
	deleteClinicTaskApi,
	updateClinicTaskStatusApi,
} from "../doctorWorkbenchApi";
import {
	renderDocumentTemplateApi,
	sendDocumentPepSmsApi,
	verifyDocumentPepSmsApi,
} from "../documentsApi";
import {
	fetchMkbCategoriesTreeApi,
	fetchToothDefectsTreeApi,
	updateOutpatientVerificationStatusApi,
} from "../emrApi";
import {
	retryAllFiscalQueueItemsApi,
	retryFiscalQueueItemApi,
	startFiscalQueueAutoRetryApi,
	stopFiscalQueueAutoRetryApi,
	testKktDeviceConnectionApi,
	validateFiscalReceiptDraftApi,
} from "../hardware/fiscalReceiptQueueManager";
import {
	createPatientConsentShareLinkApi,
	deletePatientReclamationApi,
	deletePatientTicketApi,
	updatePatientReclamationStatusApi,
	updatePatientTicketStatusApi,
} from "../patientsApi";
import { updateServiceBomApi } from "../pricelistApi";
import { deleteWaitlistEntryApi } from "../scheduleApi";
import { deleteStaffMemberApi, evaluateStaffPasswordApi, validateStaffDuplicatesApi } from "../settingsApi";
import { fetchSpeechLiveStatusApi } from "../systemStatusApi";
import {
	createLabOrderEventApi,
	createLabOrderItemApi,
	deleteLabOrderItemApi,
	issueLabWarrantyPassportApi,
	updateLabOrderItemApi,
	updateLabPipelineStageApi,
} from "../treatmentPlansApi";
import {
	completeVisitWorkOrderApi,
	saveVisitPhotoProtocolApi,
} from "../visitApi";

const UUID_V7_OR_ANY_RE =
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

function sampleLabItem() {
	return {
		id: "01945000-0000-7000-8000-000000000301",
		organizationId: "01945000-0000-7000-8000-000000000300",
		labOrderId: "01945000-0000-7000-8000-000000000399",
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
		priceKopecks: "1500000",
		createdAt: "2026-12-20T09:00:00.000Z",
		updatedAt: "2026-12-20T09:00:00.000Z",
	};
}

function sampleLabEvent() {
	return {
		id: "01945000-0000-7000-8000-000000000401",
		organizationId: "01945000-0000-7000-8000-000000000400",
		labOrderId: "01945000-0000-7000-8000-000000000499",
		milestone: "cad_modeling",
		actorType: "clinic_doctor",
		actorId: null,
		actorName: "Врач-ортопед",
		notes: "Согласована форма",
		barcodeScanned: null,
		photoUrls: [],
		cadPreviewGlbUrl: null,
		createdAt: "2026-12-20T10:00:00.000Z",
	};
}

describe("Batch 6 wired lab mutations and clinic *Api.ts clients (45 routes)", () => {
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
				body: typeof init?.body === "string" ? init.body : null,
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

	function assertMutationHeaders(req: CapturedRequest | undefined, expectedMethod: string) {
		assert.ok(req, "expected captured request");
		assert.equal(req.method, expectedMethod);
		assert.equal(req.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in req.headers, false);
		assert.match(req.headers["idempotency-key"] ?? "", UUID_V7_OR_ANY_RE);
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

	it("wires all 6 lab order mutation endpoints with auth, idempotency, encoding, and validation", async () => {
		mockFetch(201, JSON.stringify({ success: true, item: sampleLabItem() }));
		const created = await createLabOrderItemApi(
			"ord/1?a=2",
			{ toothFdi: 16, priceKopecks: "1500000" },
			{ headers: { "X-Dente-Admin-Secret": "strip" } },
		);
		assert.equal(created.toothFdi, 16);
		assert.equal(calls[0]?.url, "/api/lab/orders/ord%2F1%3Fa%3D2/items");
		assertMutationHeaders(calls[0], "POST");

		mockFetch(200, JSON.stringify({ success: true, item: sampleLabItem() }));
		const updated = await updateLabOrderItemApi(
			"ord/1",
			"item/2",
			{ shadeFinal: "A1" },
		);
		assert.equal(updated.shadeFinal, "A2");
		assert.equal(calls[1]?.url, "/api/lab/orders/ord%2F1/items/item%2F2");
		assertMutationHeaders(calls[1], "PUT");

		mockFetch(200, JSON.stringify({ success: true, deletedId: "item-1" }));
		const deletedId = await deleteLabOrderItemApi("ord/1", "item/1");
		assert.equal(deletedId, "item-1");
		assert.equal(calls[2]?.url, "/api/lab/orders/ord%2F1/items/item%2F1");
		assertMutationHeaders(calls[2], "DELETE");

		mockFetch(201, JSON.stringify({ success: true, event: sampleLabEvent() }));
		const ev = await createLabOrderEventApi("ord-1", { milestone: "cad_modeling" });
		assert.equal(ev.milestone, "cad_modeling");
		assert.equal(calls[3]?.url, "/api/lab/orders/ord-1/events");
		assertMutationHeaders(calls[3], "POST");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				hasCertificate: true,
				certificateNumber: "WP-TEST-1",
				certificateId: "01945000-0000-7000-8000-000000000501",
				passport: { orderNumber: "ЛАБ-1" },
				integritySha256: "abc123",
			}),
		);
		const passport = await issueLabWarrantyPassportApi("ord-1");
		assert.equal(passport.hasCertificate, true);
		assert.equal(calls[4]?.url, "/api/lab/orders/ord-1/warranty-passport");
		assertMutationHeaders(calls[4], "POST");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				stage: "otk_control",
				stageDefinition: { id: "otk_control" },
				order: { id: "ord-1" },
			}),
		);
		const stage = await updateLabPipelineStageApi("ord-1", { stage: "otk_control" });
		assert.equal(stage.stage, "otk_control");
		assert.equal(calls[5]?.url, "/api/lab/orders/ord-1/pipeline-stage");
		assertMutationHeaders(calls[5], "POST");

		// Reject empty ids without issuing HTTP calls
		const countBefore = calls.length;
		await assert.rejects(() => createLabOrderItemApi("  ", { toothFdi: 16 }), HttpResponseError);
		await assert.rejects(() => deleteLabOrderItemApi("ord-1", " "), HttpResponseError);
		await assert.rejects(() => issueLabWarrantyPassportApi(""), HttpResponseError);
		assert.equal(calls.length, countBefore);

		// Reject HTTP 403 and invalid JSON
		mockFetch(403, JSON.stringify({ message: "Недостаточно прав" }));
		await assert.rejects(
			() => updateLabPipelineStageApi("ord-1", { stage: "otk_control" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
		mockFetch(200, "{broken");
		await assert.rejects(
			() => createLabOrderEventApi("ord-1", { milestone: "cad_modeling" }),
			HttpResponseError,
		);
	});

	it("wires cashbox, fiscal queue, and communications mutations cleanly", async () => {
		mockFetch(200, JSON.stringify({ success: true, isDuplicate: false }));
		await debitPatientAdvanceApi("pat-1", { amountKopecks: 50000 });
		assert.equal(calls.at(-1)?.url, "/api/cashbox/patients/pat-1/advance/debit");
		assertMutationHeaders(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ data: { id: "box-1", kkmActive: true } }));
		await updateCashBoxApi("box-1", { kkmActive: true });
		assert.equal(calls.at(-1)?.url, "/api/cash/cash-box/box-1");
		assertMutationHeaders(calls.at(-1), "PATCH");

		mockFetch(200, JSON.stringify({ success: true }));
		await retryTransactionFiscalizeApi("tx-1");
		assert.equal(calls.at(-1)?.url, "/api/cashbox/transactions/tx-1/retry-fiscalize");
		assertMutationHeaders(calls.at(-1), "POST");

		mockFetch(200, JSON.stringify({ success: true, status: "printed", retryCount: 1 }));
		await retryFiscalQueueItemApi("q-1");
		assert.equal(calls.at(-1)?.url, "/api/fiscal/queue/q-1/retry");
		assertMutationHeaders(calls.at(-1), "POST");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				totalProcessed: 2,
				processedCount: 2,
				printedCount: 2,
				failedCount: 0,
			}),
		);
		await retryAllFiscalQueueItemsApi();
		assert.equal(calls.at(-1)?.url, "/api/fiscal/queue/retry-all");

		mockFetch(200, JSON.stringify({ success: true, message: "Запущено" }));
		await startFiscalQueueAutoRetryApi();
		assert.equal(calls.at(-1)?.url, "/api/fiscal/queue/auto-retry/start");
		mockFetch(200, JSON.stringify({ success: true, message: "Остановлено" }));
		await stopFiscalQueueAutoRetryApi();
		assert.equal(calls.at(-1)?.url, "/api/fiscal/queue/auto-retry/stop");

		mockFetch(200, JSON.stringify({ success: true, host: "192.168.1.10", port: 16732 }));
		await testKktDeviceConnectionApi({ host: "192.168.1.10", port: 16732 });
		assert.equal(calls.at(-1)?.url, "/api/fiscal/devices/test-connection");

		mockFetch(200, JSON.stringify({ valid: true }));
		await validateFiscalReceiptDraftApi({ items: [] });
		assert.equal(calls.at(-1)?.url, "/api/fiscal/validate");

		mockFetch(200, JSON.stringify({ ok: true, updatedCount: 3 }));
		await markStaffChatChannelReadApi("ch-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/staff-chat/read");

		mockFetch(200, JSON.stringify({ success: true, chatId: "chat-1", lockedByAgent: "Оператор" }));
		await lockCommunicationChatApi("chat-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/chats/chat-1/lock");
		await heartbeatCommunicationChatLockApi("chat-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/chats/chat-1/heartbeat");

		mockFetch(200, JSON.stringify({ success: true, chatId: "chat-1", released: true }));
		await unlockCommunicationChatApi("chat-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/chats/chat-1/unlock");

		mockFetch(200, JSON.stringify({ locked: false }));
		await fetchCommunicationChatLockStatusApi("chat-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/communications/chats/chat-1/lock-status");
		assert.equal(calls.at(-1)?.method, "GET");
	});

	it("wires documents, emr, pricelist, patients, schedule, settings, tasks, visits, and sanpin routes", async () => {
		mockFetch(200, JSON.stringify({ html: "<p>ok</p>" }));
		await renderDocumentTemplateApi("tpl-1", {});
		assert.equal(calls.at(-1)?.url, "/api/document-templates/tpl-1/render");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				smsSent: true,
				cooldownSeconds: 60,
				expiresInSeconds: 180,
				targetPhone: "+7***0000",
			}),
		);
		await sendDocumentPepSmsApi({
			patientId: "01945000-0000-7000-8000-000000000001",
			phone: "+79001112233",
		});
		assert.equal(calls.at(-1)?.url, "/api/documents/pep-sms/send");

		mockFetch(
			200,
			JSON.stringify({
				verified: true,
				verifiedAt: "2026-12-21T10:00:00.000Z",
				otpId: "01945000-0000-7000-8000-000000000002",
			}),
		);
		await verifyDocumentPepSmsApi({
			patientId: "01945000-0000-7000-8000-000000000001",
			code: "123456",
		});
		assert.equal(calls.at(-1)?.url, "/api/documents/pep-sms/verify");

		mockFetch(200, JSON.stringify({ totalCount: 0, tree: {} }));
		await fetchToothDefectsTreeApi();
		assert.equal(calls.at(-1)?.url, "/api/catalogs/tooth-defects/tree");

		mockFetch(200, JSON.stringify({ items: [] }));
		await fetchMkbCategoriesTreeApi({ dentalOnly: true });
		assert.equal(calls.at(-1)?.url, "/api/catalogs/mkb/categories/tree?dentalOnly=true");

		mockFetch(200, JSON.stringify({ success: true, verification: { id: "v-1" } }));
		await updateOutpatientVerificationStatusApi("v-1", { status: "approved" });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/outpatient/verify/v-1/status");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				bom: { serviceId: "svc-1", title: "Карта", status: "active", items: [], totalMaterialsCostRub: 0 },
			}),
		);
		await updateServiceBomApi("svc-1", { items: [] });
		assert.equal(calls.at(-1)?.url, "/api/pricelist/svc-1/bom");

		mockFetch(200, JSON.stringify({ id: "t-1", status: "completed" }));
		await updatePatientTicketStatusApi("pat-1", "t-1", "completed");
		assert.equal(calls.at(-1)?.url, "/api/patients/pat-1/tickets/t-1");
		await deletePatientTicketApi("pat-1", "t-1");
		assert.equal(calls.at(-1)?.method, "DELETE");

		mockFetch(200, JSON.stringify({ id: "r-1", status: "resolved" }));
		await updatePatientReclamationStatusApi("pat-1", "r-1", "resolved");
		assert.equal(calls.at(-1)?.url, "/api/patients/pat-1/reclamations/r-1");
		await deletePatientReclamationApi("pat-1", "r-1");
		assert.equal(calls.at(-1)?.method, "DELETE");

		mockFetch(200, JSON.stringify({ signUrl: "https://example.local/s" }));
		await createPatientConsentShareLinkApi("pat-1", { channel: "sms" });
		assert.equal(calls.at(-1)?.url, "/api/patients/pat-1/consents/share-link");

		mockFetch(200, JSON.stringify({ success: true }));
		await deleteWaitlistEntryApi("wl-1");
		assert.equal(calls.at(-1)?.url, "/api/waitlist/wl-1");

		mockFetch(200, JSON.stringify({ score: 4 }));
		await evaluateStaffPasswordApi("Synthetic-Strong-Key-2026!");
		assert.equal(calls.at(-1)?.url, "/api/staff/evaluate-password");

		mockFetch(200, JSON.stringify({ isDuplicate: false, conflict: null }));
		await validateStaffDuplicatesApi({ fullName: "Тест Врач" });
		assert.equal(calls.at(-1)?.url, "/api/staff/validate-duplicates");

		mockFetch(200, JSON.stringify({ success: true }));
		await deleteStaffMemberApi("staff-1");
		assert.equal(calls.at(-1)?.url, "/api/settings/staff/staff-1");

		mockFetch(200, JSON.stringify({ id: "task-1", status: "completed" }));
		await updateClinicTaskStatusApi("task-1", "completed");
		assert.equal(calls.at(-1)?.url, "/api/tasks/task-1");
		await deleteClinicTaskApi("task-1");
		assert.equal(calls.at(-1)?.method, "DELETE");

		mockFetch(200, JSON.stringify({ ok: true }));
		await completeVisitWorkOrderApi("visit-1");
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/visits/visit-1/complete-work-order");

		mockFetch(200, JSON.stringify({ success: true, protocol: { id: "pp-1" } }));
		await saveVisitPhotoProtocolApi("visit-1", { presetId: "express_6_slots", slots: {} });
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/visits/visit-1/photo-protocol");

		mockFetch(201, JSON.stringify({ success: true, test: { id: "dt-1" } }));
		await createSterilizationDailyTestApi({ autoclaveId: "АК-01" });
		assert.equal(calls.at(-1)?.url, "/api/sanpin/sterilization/daily-tests");

		mockFetch(200, JSON.stringify({ success: true, barcode: "BC-1" }));
		await generateSterilizationBarcodeApi({ cycleId: 1, trayCode: "T1" });
		assert.equal(calls.at(-1)?.url, "/api/sanpin/sterilization/generate-barcode");

		mockFetch(201, JSON.stringify({ id: "log-1" }));
		await scanSterilizationBarcodeApi({ barcode: "BC-1" });
		assert.equal(calls.at(-1)?.url, "/api/sanpin/sterilization/scan");

		mockFetch(200, JSON.stringify({ success: true }));
		await linkSterilizationToVisitApi({ visitId: "01945000-0000-7000-8000-000000000901" });
		assert.equal(calls.at(-1)?.url, "/api/sanpin/sterilization/link");

		mockFetch(200, JSON.stringify({ success: true }));
		await unsealSterilizationPackageApi({ barcode: "BC-1" });
		assert.equal(calls.at(-1)?.url, "/api/sanpin/sterilization/unseal");

		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				provider: "gemini_transcribe_live",
				endpoint: "wss://example.local/live",
				routing: "direct",
				model: "models/gemini-3.5-transcribe-live",
				proxy: { enabled: false, url: null, protocol: null, host: null, port: null, hasAuth: false },
				keyPool: {
					configuredKeyCount: 1,
					availableKeyCount: 1,
					coolingDownKeyCount: 0,
					rotationEnabled: true,
				},
				dentalVocabularyTermsCount: 42,
			}),
		);
		const speechStatus = await fetchSpeechLiveStatusApi({
			headers: { "X-Dente-Admin-Secret": "strip" },
		});
		assert.equal(speechStatus.ok, true);
		assert.equal(speechStatus.dentalVocabularyTermsCount, 42);
		assert.equal(calls.at(-1)?.url, "http://127.0.0.1:5173/api/v1/speech/live/status");
		assert.equal(calls.at(-1)?.method, "GET");
		assert.equal(calls.at(-1)?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls.at(-1)?.headers ?? {}), false);
	});
});
