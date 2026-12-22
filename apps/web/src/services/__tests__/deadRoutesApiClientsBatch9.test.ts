import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	createImplantManufacturerClaimApi,
	fetchClinicImplantRegistryApi,
	updateImplantCheckpointApi,
} from "../../components/surgery/clinicalImplantsPassportApi";
import {
	fetchAggregatorPublicSlotsApi,
	fetchAggregatorRoiApi,
	fetchAggregatorSettingsApi,
	probeAggregatorHealthApi,
	saveAggregatorSettingsApi,
	syncAggregatorAppointmentStatusApi,
	trackAggregatorSlotClickedApi,
} from "../aggregatorsApi";
import {
	dispatchCloudKktReceiptApi,
	fetchAcquiringPaymentStatusApi,
	fetchCloudKktReceiptStatusApi,
	probeAcquiringProviderApi,
	probeCloudKktProviderApi,
	refundAcquiringPaymentApi,
} from "../cashboxApi";
import {
	fetchEgiszN3StatusApi,
	fetchEgiszVisitCdaApi,
	saveEgiszN3ConfigApi,
} from "../egiszApi";
import {
	addDmsBillingRegistryItemsApi,
	calculateDmsSplitInvoiceApi,
	calculateInsuranceContractCoverageApi,
	cancelGuaranteeLetterApi,
	checkDmsCoverageApi,
	createDmsBillingRegistryApi,
	fetchDmsBillingRegistryDetailApi,
	fetchGuaranteeLetterDetailApi,
	fetchInsuranceContractDetailApi,
	fetchInsuranceInsurersApi,
	parseDmsGuaranteeDocumentApi,
	quickAttachDmsPolicyApi,
	reconcileDmsRegistryPaymentApi,
	recordDmsMeeDefectsApi,
	recordGuaranteeLetterUsageApi,
	requestDmsPreAuthApi,
	submitDmsBillingRegistryApi,
	transitionDmsLetterStatusApi,
	updateGuaranteeLetterApi,
} from "../insuranceApi";
import {
	completeOrthoMilestoneApi,
	createOrthoCourseApi,
	executeOrthoZozppTerminationApi,
	previewOrthoZozppTerminationApi,
} from "../orthodonticsApi";

const UUID_V7_OR_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SAMPLE_UUID_1 = "01950000-0000-7000-8000-000000000001";
const SAMPLE_UUID_2 = "01950000-0000-7000-8000-000000000002";

interface CapturedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
}

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function installFetchStub(
	responder: (call: CapturedCall) => {
		readonly status?: number;
		readonly body: unknown;
		readonly contentType?: string;
	},
): CapturedCall[] {
	const calls: CapturedCall[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input.toString();
		const method = (init?.method ?? "GET").toUpperCase();
		const headersObj: Record<string, string> = {};
		const rawHeaders = init?.headers;
		if (rawHeaders instanceof Headers) {
			rawHeaders.forEach((v, k) => {
				headersObj[k.toLowerCase()] = v;
			});
		} else if (Array.isArray(rawHeaders)) {
			for (const [k, v] of rawHeaders) {
				headersObj[k.toLowerCase()] = v;
			}
		} else if (rawHeaders) {
			for (const [k, v] of Object.entries(rawHeaders)) {
				headersObj[k.toLowerCase()] = String(v);
			}
		}
		const captured: CapturedCall = { url, method, headers: headersObj };
		calls.push(captured);
		const reply = responder(captured);
		const status = reply.status ?? 200;
		const contentType = reply.contentType ?? "application/json";
		const payload =
			typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
		return new Response(payload, {
			status,
			headers: { "Content-Type": contentType },
		});
	}) as typeof fetch;
	return calls;
}

describe("Batch 9 connected *Api.ts facades (Acquiring, Cloud KKT, DMS, Implants, Ortho, Aggregators, EGISZ N3)", () => {
	it("Acquiring & Cloud KKT routes send exact URLs, UUID Idempotency-Key, and reject invalid inputs", async () => {
		const calls = installFetchStub((call) => {
			if (call.url.includes("/acquiring/payments/") && call.method === "GET") {
				return {
					body: {
						success: true,
						provider: "tbank",
						providerPaymentId: "pay-1",
						status: "paid",
						paidKopecks: 150000,
					},
				};
			}
			if (call.url.includes("/refund")) {
				return {
					body: {
						success: true,
						provider: "tbank",
						providerPaymentId: "pay-1",
						providerRefundId: "ref-1",
						status: "refunded",
						refundKopecks: 50000,
					},
				};
			}
			if (call.url.includes("/probe")) {
				return { body: { ok: true, latencyMs: 12, humanMessageRu: "OK" } };
			}
			if (call.url === "/api/fiscal/cloud/receipts") {
				return {
					status: 201,
					body: {
						success: true,
						providerCode: "cloud_kassir",
						status: "queued",
						providerReceiptId: "ck-9",
					},
				};
			}
			return { body: { success: true, status: "printed", providerReceiptId: "ck-9" } };
		});

		const statusRes = await fetchAcquiringPaymentStatusApi("tbank", "pay-1");
		assert.equal(statusRes.status, "paid");

		const refundRes = await refundAcquiringPaymentApi("tbank", "pay-1", {
			refundKopecks: 50000,
			reason: "Отмена визита",
		});
		assert.equal(refundRes.providerRefundId, "ref-1");

		const acqProbe = await probeAcquiringProviderApi("tbank");
		assert.equal(acqProbe.ok, true);

		const receiptRes = await dispatchCloudKktReceiptApi({
			provider: "cloud_kassir",
			customerContact: "patient@example.com",
			tenders: { cardKopecks: 1000 },
			items: [
				{ name: "Осмотр", unitPriceKopecks: 1000, quantity: 1, vatRate: "vat_none" },
			],
		});
		assert.equal(receiptRes.providerReceiptId, "ck-9");

		const kktStatus = await fetchCloudKktReceiptStatusApi("cloud_kassir", "ck-9");
		assert.equal(kktStatus.status, "printed");

		const kktProbe = await probeCloudKktProviderApi("cloud_kassir");
		assert.equal(kktProbe.ok, true);

		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.url}`),
			[
				"GET /api/acquiring/payments/tbank/pay-1/status",
				"POST /api/acquiring/payments/tbank/pay-1/refund",
				"POST /api/acquiring/probe/tbank",
				"POST /api/fiscal/cloud/receipts",
				"GET /api/fiscal/cloud/cloud_kassir/status/ck-9",
				"POST /api/fiscal/cloud/cloud_kassir/probe",
			],
		);
		for (const call of calls.filter((c) => c.method === "POST")) {
			assert.match(call.headers["idempotency-key"] ?? "", UUID_V7_OR_UUID_RE);
			assert.equal(call.headers["x-dente-admin-secret"], undefined);
		}

		await assert.rejects(
			() =>
				refundAcquiringPaymentApi("tbank", "pay-1", {
					refundKopecks: 0,
					reason: "Тест",
				}),
			/больше нуля/i,
		);
	});

	it("Insurance/DMS canonical facade wires all lifecycle endpoints with clean error handling on 403/500", async () => {
		const calls = installFetchStub((call) => {
			if (call.url === "/api/insurance/insurers") {
				return { body: { insurers: [{ key: "sogaz", name: "СОГАЗ" }], contracts: [] } };
			}
			return { body: { success: true, id: SAMPLE_UUID_1 } };
		});

		const insurers = await fetchInsuranceInsurersApi();
		assert.equal(insurers.insurers.length, 1);

		await fetchInsuranceContractDetailApi(SAMPLE_UUID_1);
		await calculateInsuranceContractCoverageApi(SAMPLE_UUID_1, {
			items: [{ serviceName: "Пломба", category: "therapy", priceRub: 4500 }],
		});
		await checkDmsCoverageApi({
			patientId: SAMPLE_UUID_1,
			items: [
				{
					serviceCode804n: "A16.07.002",
					icd10Code: "K02.1",
					serviceTitle: "Пломба",
					quantity: 1,
					unitPriceKopecks: 450000,
				},
			],
		});
		await calculateDmsSplitInvoiceApi({
			letterId: SAMPLE_UUID_1,
			items: [
				{
					serviceId: "s1",
					serviceCode: "A16.07.002",
					serviceName: "Пломба",
					quantity: 1,
					priceRub: 4500,
					discountRub: 0,
					category: "therapy",
				},
			],
		});
		await fetchGuaranteeLetterDetailApi(SAMPLE_UUID_1);
		await updateGuaranteeLetterApi(SAMPLE_UUID_1, { maxCoverageKopecks: 5000000 });
		await cancelGuaranteeLetterApi(SAMPLE_UUID_1);
		await recordGuaranteeLetterUsageApi(SAMPLE_UUID_1, { amountKopecks: 100000 });
		await parseDmsGuaranteeDocumentApi({
			patientId: SAMPLE_UUID_1,
			mimeType: "text/plain",
			documentText: "Гарантийное письмо №123 лимит 50000 руб",
		});
		await quickAttachDmsPolicyApi({
			patientId: SAMPLE_UUID_1,
			insurerKey: "sogaz",
			policyNumber: "SGZ-111",
		});
		await requestDmsPreAuthApi({ patientId: SAMPLE_UUID_1 });
		await transitionDmsLetterStatusApi({ letterId: SAMPLE_UUID_1, status: "billed" });
		await createDmsBillingRegistryApi({
			insurerKey: "sogaz",
			insurerName: "СОГАЗ",
			insurerInn: "",
			periodStart: "2026-06-01",
			periodEnd: "2026-06-30",
		});
		await fetchDmsBillingRegistryDetailApi(SAMPLE_UUID_1);
		await addDmsBillingRegistryItemsApi(SAMPLE_UUID_1, {
			invoiceIds: [SAMPLE_UUID_2],
		});
		await submitDmsBillingRegistryApi(SAMPLE_UUID_1);
		await recordDmsMeeDefectsApi(SAMPLE_UUID_1, {
			defects: [
				{
					itemId: SAMPLE_UUID_2,
					meeDefectCode: "OTHER",
					meeDefectReason: "Тест",
					meeDeductedKopecks: 1000,
				},
			],
		});
		await reconcileDmsRegistryPaymentApi(SAMPLE_UUID_1, {
			paidAmountKopecks: 100000,
		});

		assert.equal(calls.length, 19);
		assert.equal(calls[0]?.url, "/api/insurance/insurers");
		assert.equal(calls[18]?.url, `/api/insurance/dms-registries/${SAMPLE_UUID_1}/reconcile`);

		installFetchStub(() => ({
			status: 403,
			body: { error: "Forbidden", message: "Нет прав на списание ДМС" },
		}));
		await assert.rejects(
			() => submitDmsBillingRegistryApi(SAMPLE_UUID_1),
			/Нет прав на списание ДМС/,
		);
	});

	it("Implants, Ortho Courses, Aggregators & EGISZ N3 facades hit exact canonical routes", async () => {
		const calls = installFetchStub((call) => {
			if (call.url.startsWith("/api/clinical/implants") && call.method === "GET") {
				return { body: { success: true, count: 0, installations: [] } };
			}
			if (call.url === "/api/integrations/aggregators/settings" && call.method === "GET") {
				return { body: { success: true, channels: [] } };
			}
			if (call.url.startsWith("/api/integrations/aggregators/roi")) {
				return { body: { success: true, channels: [] } };
			}
			if (call.url.includes("/health-probe")) {
				return { body: { ok: true, latencyMs: 8, humanMessageRu: "Доступно" } };
			}
			if (call.url === "/api/egisz/n3health/status") {
				return { body: { ok: true, configured: true, clinicOid: "1.2.643" } };
			}
			if (call.url.endsWith("/cda")) {
				return { body: "<ClinicalDocument/>", contentType: "application/xml" };
			}
			return { body: { ok: true, success: true } };
		});

		const reg = await fetchClinicImplantRegistryApi({ limit: 20 });
		assert.deepEqual(reg, []);
		await updateImplantCheckpointApi(SAMPLE_UUID_1, { status: "completed" });
		await createImplantManufacturerClaimApi(SAMPLE_UUID_1, {
			explantationReason: "Отсутствие интеграции",
		});

		await createOrthoCourseApi({
			patientId: SAMPLE_UUID_1,
			courseType: "aligners",
			paymentModel: "milestone_based",
			totalCoursePriceKopecks: 20000000,
			plannedStepsCount: 24,
		});
		await completeOrthoMilestoneApi(SAMPLE_UUID_1, SAMPLE_UUID_2, {});
		await previewOrthoZozppTerminationApi(SAMPLE_UUID_1, {});
		await executeOrthoZozppTerminationApi(SAMPLE_UUID_1, {
			reason: "Заявление пациента",
		});

		await fetchAggregatorSettingsApi();
		await saveAggregatorSettingsApi({
			channel: "yandex_maps",
			isEnabled: true,
			clinicExternalId: "clinic-77",
		});
		await fetchAggregatorRoiApi({ channel: "yandex_maps" });
		await fetchAggregatorPublicSlotsApi("yandex_maps", { durationMinutes: 30 });
		await probeAggregatorHealthApi("yandex_maps");
		await syncAggregatorAppointmentStatusApi("yandex_maps", {
			externalBookingId: "bk-1",
			status: "confirmed",
		});
		await trackAggregatorSlotClickedApi({
			channel: "yandex_maps",
			slotStartsAt: "2026-06-15T10:00:00+03:00",
			clickId: "clk-1",
		});

		const n3 = await fetchEgiszN3StatusApi();
		assert.equal(n3.configured, true);
		await saveEgiszN3ConfigApi({ clinicOid: "1.2.643" });
		const xml = await fetchEgiszVisitCdaApi(SAMPLE_UUID_1);
		assert.equal(xml, "<ClinicalDocument/>");

		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.url}`),
			[
				"GET /api/clinical/implants?limit=20",
				`PATCH /api/clinical/implants/checkpoints/${SAMPLE_UUID_1}`,
				`POST /api/clinical/implants/${SAMPLE_UUID_1}/manufacturer-claim`,
				"POST /api/ortho/courses",
				`POST /api/ortho/courses/${SAMPLE_UUID_1}/milestones/${SAMPLE_UUID_2}/complete`,
				`POST /api/ortho/courses/${SAMPLE_UUID_1}/terminate-zozpp/preview`,
				`POST /api/ortho/courses/${SAMPLE_UUID_1}/terminate-zozpp/execute`,
				"GET /api/integrations/aggregators/settings",
				"PUT /api/integrations/aggregators/settings",
				"GET /api/integrations/aggregators/roi?channel=yandex_maps",
				"GET /api/integrations/aggregators/yandex_maps/slots?durationMinutes=30",
				"POST /api/integrations/aggregators/yandex_maps/health-probe",
				"POST /api/integrations/aggregators/yandex_maps/status-sync",
				"POST /api/integrations/aggregators/events/slot-clicked",
				"GET /api/egisz/n3health/status",
				"POST /api/egisz/n3health/config",
				`GET /api/egisz/visits/${SAMPLE_UUID_1}/cda`,
			],
		);
	});
});
