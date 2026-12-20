import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { ToothHistoryChronicle } from "../../components/odontogram/ToothHistoryChronicle";
import {
	formatRuDateShort,
	matchesToothHistoryFilter,
	ToothConnectionsSummaryCards,
	ToothTimelineEventActions,
} from "../../components/odontogram/toothHistoryConnectionsCards";
import { DenteSegmented } from "../../components/ui";
import {
	fetchToothConnectionsApi,
	saveToothStateApi,
	type ToothConnectionsResponse,
} from "../odontogramApiClient";

function buildValidConnectionsPayload(): ToothConnectionsResponse {
	return {
		success: true,
		patientId: "11111111-1111-4111-8111-111111111111",
		toothNumber: 16,
		toothState: {
			state: "Crown",
			stateRu: "коронка",
			surfaces: ["O", "M"],
			isExternalWork: false,
			updatedAtIso: "2026-08-10T11:00:00.000Z",
		},
		summary: {
			eventsCount: 3,
			visitsCount: 1,
			plansCount: 1,
			invoicesCount: 1,
			totalInvoicedKopecks: 3_200_000,
			totalPaidKopecks: 1_500_000,
			totalDebtKopecks: 1_700_000,
			labOrdersCount: 1,
			scansCount: 1,
			hasActiveWarranty: true,
			isExternalWork: false,
		},
		events: [
			{
				type: "invoice",
				date: "2026-08-05T10:00:00.000Z",
				description: "Счёт СЧ-12345678",
				authorId: "Касса",
				amountKopecks: 3_200_000,
				statusLabel: "Частично",
				links: { invoiceId: "inv-1", visitId: "vis-1" },
			},
		],
		pagination: {
			total: 3,
			limit: 50,
			offset: 0,
			hasMore: false,
		},
		connections: {
			diaries: [],
			plans: [
				{
					planId: "plan-1",
					itemId: "item-1",
					planName: "Ортопедия 16",
					serviceTitle: "Коронка из диоксида циркония",
					phase: 2,
					quantity: 1,
					priceKopecks: 3_200_000,
					status: "approved",
					statusRu: "Утверждена",
					createdAtIso: "2026-08-01T10:00:00.000Z",
				},
			],
			invoices: [
				{
					invoiceId: "inv-1",
					invoiceNumber: "СЧ-12345678",
					status: "issued",
					paymentStatus: "partial",
					paymentStatusRu: "Частично",
					totalKopecks: 3_200_000,
					totalKopecksStr: "3200000",
					toothItemsTotalKopecks: 3_200_000,
					paidKopecks: 1_500_000,
					paidKopecksStr: "1500000",
					debtKopecks: 1_700_000,
					debtKopecksStr: "1700000",
					refundedKopecks: 0,
					visitId: "vis-1",
					planId: "plan-1",
					issuedAtIso: "2026-08-05T10:00:00.000Z",
					paidAtIso: null,
					createdAtIso: "2026-08-05T10:00:00.000Z",
					items: [
						{
							name: "Коронка циркониевая 16",
							quantity: 1,
							totalKopecks: 3_200_000,
						},
					],
				},
			],
			labOrders: [
				{
					labOrderId: "lab-1",
					orderNumber: "ZTL-160",
					workType: "Коронка цельноциркониевая",
					material: "Диоксид циркония",
					colorVita: "A2",
					status: "in_progress",
					statusRu: "В работе",
					laboratoryName: "Лаборатория ДентАрт",
					dueDateIso: "2026-08-15T12:00:00.000Z",
					createdAtIso: "2026-08-02T09:00:00.000Z",
					priceKopecks: 950_000,
					isWarranty: false,
				},
			],
			scans: [
				{
					studyId: "study-1",
					source: "imaging_study",
					title: "Прицельный снимок зуба 16",
					modality: "IO",
					modalityRu: "Визиограф",
					previewUrl: "/api/imaging/studies/study-1/preview",
					capturedAtIso: "2026-08-03T10:00:00.000Z",
					visitId: "vis-1",
					aiSummary: null,
				},
			],
			warranty: {
				isExternalWork: false,
				hasActiveWarranty: true,
				status: "active",
				statusRu: "Действует",
				certificateNumber: "GAR-2026-016",
				expiresAtIso: "2028-08-10T11:00:00.000Z",
				warrantyMonths: 24,
				certificates: [
					{
						certificateId: "cert-1",
						certificateNumber: "GAR-2026-016",
						source: "certificate",
						status: "active",
						statusRu: "Действует",
						warrantyMonths: 24,
						serviceLifeMonths: 120,
						issuedAtIso: "2026-08-10T11:00:00.000Z",
						expiresAtIso: "2028-08-10T11:00:00.000Z",
						nextRecallDateIso: null,
						isPrognosticNoWarranty: false,
					},
				],
			},
			periodontal: [],
		},
		links: {
			latestVisitId: "vis-1",
			latestPlanId: "plan-1",
			latestInvoiceId: "inv-1",
			latestLabOrderId: "lab-1",
			latestStudyId: "study-1",
			latestCertificateId: "cert-1",
		},
	};
}

function readHeaderValue(headers: HeadersInit | undefined, name: string): string | null {
	if (!headers) return null;
	if (headers instanceof Headers) return headers.get(name);
	if (Array.isArray(headers)) {
		const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
		return found ? found[1] : null;
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === name.toLowerCase()) return v;
	}
	return null;
}

describe("odontogramApiClient & ToothHistoryChronicle 2.0 (6G)", () => {
	const originalFetch = globalThis.fetch;
	const hadStorage = typeof globalThis.localStorage !== "undefined";

	before(() => {
		const store = new Map<string, string>();
		store.set("dente_staff_token", "staff-test-jwt-token");
		store.set("dente_clinic_token", "clinic-test-jwt-token");
		if (!hadStorage) {
			Reflect.set(globalThis, "localStorage", {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => {
					store.set(k, v);
				},
				removeItem: (k: string) => {
					store.delete(k);
				},
				clear: () => {
					store.clear();
				},
			});
		}
	});

	after(() => {
		globalThis.fetch = originalFetch;
		if (!hadStorage) {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	test("fetchToothConnectionsApi unwraps envelope, validates Zod schema & sends Bearer auth headers", async () => {
		const payload = buildValidConnectionsPayload();
		let capturedUrl = "";
		let capturedAuth = "";

		globalThis.fetch = async (input, init) => {
			capturedUrl = typeof input === "string" ? input : input.toString();
			capturedAuth = readHeaderValue(init?.headers, "Authorization") ?? "";
			return new Response(JSON.stringify({ success: true, data: payload }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const result = await fetchToothConnectionsApi(payload.patientId, 16, {
			limit: 25,
			offset: 5,
		});
		assert.ok(capturedUrl.includes(`/api/odontogram/tooth-connections/${payload.patientId}/16`));
		assert.ok(capturedUrl.includes("limit=25"));
		assert.ok(capturedUrl.includes("offset=5"));
		assert.ok(capturedAuth.startsWith("Bearer "));
		assert.equal(result.toothNumber, 16);
		assert.equal(result.connections.invoices[0]?.paymentStatusRu, "Частично");
		assert.equal(result.connections.labOrders[0]?.orderNumber, "ZTL-160");
	});

	test("fetchToothConnectionsApi throws HttpResponseError on 403/500 and invalid contract payload (no silent null)", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Нет прав доступа к карте" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});

		await assert.rejects(
			() => fetchToothConnectionsApi("11111111-1111-4111-8111-111111111111", 16),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 403);
				return true;
			},
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ success: true, toothNumber: "not-a-number" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		await assert.rejects(
			() => fetchToothConnectionsApi("11111111-1111-4111-8111-111111111111", 16),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 200);
				assert.ok(err.message.includes("не соответствует ожидаемому формату"));
				return true;
			},
		);
	});

	test("saveToothStateApi attaches RFC 9562 UUIDv7 Idempotency-Key & Authorization Bearer", async () => {
		let capturedIdemKey = "";
		let capturedMethod = "";

		globalThis.fetch = async (_input, init) => {
			capturedMethod = init?.method ?? "";
			capturedIdemKey = readHeaderValue(init?.headers, "Idempotency-Key") ?? "";
			return new Response(JSON.stringify({ success: true, status: "saved" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const res = await saveToothStateApi("11111111-1111-4111-8111-111111111111", {
			toothNumber: 16,
			state: "Filled",
		});
		assert.equal(capturedMethod, "POST");
		assert.match(
			capturedIdemKey,
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
		);
		assert.equal(res.success, true);
	});

	test("matchesToothHistoryFilter & formatRuDateShort handle all 6 chronicle filters and dates", () => {
		assert.equal(matchesToothHistoryFilter("diary", "all"), true);
		assert.equal(matchesToothHistoryFilter("diary", "clinical"), true);
		assert.equal(matchesToothHistoryFilter("treatment_procedure", "clinical"), true);
		assert.equal(matchesToothHistoryFilter("invoice", "clinical"), false);
		assert.equal(matchesToothHistoryFilter("invoice", "finance"), true);
		assert.equal(matchesToothHistoryFilter("plan", "finance"), true);
		assert.equal(matchesToothHistoryFilter("warranty", "finance"), true);
		assert.equal(matchesToothHistoryFilter("radiology_scan", "scans"), true);
		assert.equal(matchesToothHistoryFilter("lab_order", "lab"), true);
		assert.equal(matchesToothHistoryFilter("periodontogram", "perio"), true);
		assert.equal(matchesToothHistoryFilter(null, "clinical"), false);

		assert.equal(formatRuDateShort(null), "Дата не указана");
		assert.equal(formatRuDateShort("invalid-date"), "Дата не указана");
		assert.match(formatRuDateShort("2026-08-10T11:00:00.000Z"), /^\d{2}\.\d{2}\.\d{4}$/);
	});

	test("ToothConnectionsSummaryCards & ToothTimelineEventActions render real UI Kit cards & deep-link triggers", () => {
		const data = buildValidConnectionsPayload();
		const cardsHtml = renderToStaticMarkup(
			React.createElement(ToothConnectionsSummaryCards, {
				data,
				localVaultMediaCount: 2,
				onSelectFilter: () => {},
				onOpenLatestScan: () => {},
			}),
		);
		assert.ok(cardsHtml.includes("Счета"));
		assert.ok(cardsHtml.includes("Частично"));
		assert.ok(cardsHtml.includes("ЗТЛ"));
		assert.ok(cardsHtml.includes("Открыть наряд"));
		assert.ok(cardsHtml.includes("ZTL-160"));
		assert.ok(cardsHtml.includes("Гарантия"));
		assert.ok(cardsHtml.includes("Сертификат"));
		assert.ok(cardsHtml.includes("Снимки"));

		const actionsHtml = renderToStaticMarkup(
			React.createElement(ToothTimelineEventActions, {
				links: {
					visitId: "vis-1",
					invoiceId: "inv-1",
					labOrderId: "lab-1",
					planId: "plan-1",
					certificateId: "cert-1",
				},
				patientId: data.patientId,
				toothNumber: 16,
				onOpenScan: () => {},
			}),
		);
		assert.ok(actionsHtml.includes("Открыть счёт"));
		assert.ok(actionsHtml.includes("Открыть визит"));
		assert.ok(actionsHtml.includes("Показать в смете"));
		assert.ok(actionsHtml.includes("Наряд ЗТЛ"));
		assert.ok(actionsHtml.includes("Гарантийный паспорт"));
	});

	test("ToothHistoryChronicle & DenteSegmented chronicle filters render clean UI without raw UUIDs", () => {
		const html = renderToStaticMarkup(
			React.createElement(ToothHistoryChronicle, {
				patientId: "11111111-1111-4111-8111-111111111111",
				toothNumber: 16,
				onClose: () => {},
			}),
		);
		const plain = html.replace(/<!-- -->/g, "");
		assert.ok(plain.includes("История зуба 16"));
		assert.ok(plain.includes("Снимок RVG (#16)"));
		assert.ok(!plain.includes("11111111-1111-4111-8111-111111111111"));

		const segmentedHtml = renderToStaticMarkup(
			React.createElement(DenteSegmented, {
				value: "all",
				onChange: () => {},
				ariaLabel: "Фильтры хронологии зуба",
				options: [
					{ value: "all", label: "Все", count: 5 },
					{ value: "clinical", label: "Лечение и дневник", count: 2 },
					{ value: "finance", label: "План и счета", count: 1 },
					{ value: "scans", label: "Снимки", count: 1 },
					{ value: "lab", label: "ЗТЛ", count: 1 },
					{ value: "perio", label: "Пародонт", count: 0 },
				],
			}),
		);
		assert.ok(segmentedHtml.includes("Лечение и дневник"));
		assert.ok(segmentedHtml.includes("План и счета"));
		assert.ok(segmentedHtml.includes("Снимки"));
		assert.ok(segmentedHtml.includes("ЗТЛ"));
		assert.ok(segmentedHtml.includes("Пародонт"));
	});
});
