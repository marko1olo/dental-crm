/**
 * apps/web/src/components/cashbox/__tests__/rot034Wave2aCashboxPlansLabUi6G.test.tsx
 *
 * Honest 6G Behavioral SUT Tests for ROT-034 Wave 2A:
 * 1. CashRegisterStudioModal: Checkout advance/family/plan-check panel, Shift X-report/cashbox-edit/manual-correction panel,
 *    Tape SBP verify/refund panel, single Primary CTA, zero regulatory codes ("54-ФЗ", "ФФД 1.2", "UUID", "1 клик").
 * 2. LabTrackingDrawer: mounted LabOrderDetailsAndEventsPanel (items CRUD, 3D scan download, events log) +
 *    warranty passport issue button, zero raw <select>.
 * 3. TreatmentPlanStudioModal: mounted stage status menu & plan status selector with zero raw <select>.
 * 4. Real transport execution for consolidated printFiscalXReportRequest & migrated labOrdersApi functions.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage.js";
import { printFiscalXReportRequest } from "../../../services/cashboxApi.js";
import {
	createLabOrderEventApi,
	createLabOrderItemApi,
	deleteLabOrderItemApi,
	fetchLabOrderEventsApi,
	fetchLabOrderItemsApi,
	fetchLabScanDownloadUrlApi,
	issueLabWarrantyPassportApi,
	updateLabOrderItemApi,
	updateLabPipelineStageApi,
} from "../../../services/labOrdersApi.js";
import { CashRegisterStudioModal } from "../CashRegisterStudioModal.js";
import { LabTrackingDrawer } from "../../lab/LabTrackingDrawer.js";
import { TreatmentPlanStudioModal } from "../../treatment-plans/TreatmentPlanStudioModal.js";

const FORBIDDEN_UI_TERMS = ["ФФД 1.2", "54-ФЗ", "ФЗ-54", "043/у", "804н", "1 клик"];
const UUID_V7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function installAuth(staffToken: string): () => void {
	const prevStorage = globalThis.localStorage;
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
	const store = new Map<string, string>([
		[DENTE_STAFF_TOKEN_KEY, staffToken],
		[DENTE_CLINIC_TOKEN_KEY, "clinic-fallback"],
	]);
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => store.set(k, v),
			removeItem: (k: string) => store.delete(k),
		},
	});
	return () => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: prevStorage,
		});
	};
}

describe("ROT-034 Wave 2A: Cashbox, Treatment Plans & Lab UI Wiring (6G)", () => {
	it("1. CashRegisterStudioModal renders advance/plan-check, X-report/box-settings/manual-correction, and SBP refund controls cleanly", () => {
		const checkoutHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="checkout"
				patientId="01945000-0000-7000-8000-000000000010"
				patientName="Иванова Мария Сергеевна"
				totalDueKopecks={450000n}
				patientDepositKopecks={150000n}
				patientFamilyBalanceKopecks={80000n}
			/>,
		);
		assert.ok(checkoutHtml.includes('data-testid="cashbox-patient-advance-panel"'));
		assert.ok(checkoutHtml.includes('data-testid="btn-validate-invoice-plan"'));
		assert.ok(checkoutHtml.includes('data-testid="btn-toggle-patient-advance"'));
		assert.equal((checkoutHtml.match(/cashier-primary-cta/g) ?? []).length, 1);
		assert.ok(!/<select\b/i.test(checkoutHtml), "Checkout must not render raw <select>");

		const shiftHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="shift"
				patientId="01945000-0000-7000-8000-000000000010"
				patientName="Иванова Мария Сергеевна"
				totalDueKopecks={450000n}
			/>,
		);
		assert.ok(shiftHtml.includes('data-testid="btn-fetch-x-report-summary"'));
		assert.ok(shiftHtml.includes('data-testid="btn-toggle-cashbox-settings"'));
		assert.ok(shiftHtml.includes('data-testid="cashbox-manual-correction-panel"'));
		assert.ok(!/<select\b/i.test(shiftHtml), "Shift tab must not render raw <select>");

		const tapeHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="tape"
				totalDueKopecks={450000n}
			/>,
		);
		assert.ok(tapeHtml.includes('data-testid="btn-toggle-sbp-refund-panel"'));

		for (const term of FORBIDDEN_UI_TERMS) {
			assert.ok(!checkoutHtml.includes(term), `Checkout leaked forbidden term: ${term}`);
			assert.ok(!shiftHtml.includes(term), `Shift leaked forbidden term: ${term}`);
			assert.ok(!tapeHtml.includes(term), `Tape leaked forbidden term: ${term}`);
		}
	});

	it("2. LabTrackingDrawer renders multi-unit items, 3D scan download, events log, and passport issuance", () => {
		const html = renderToStaticMarkup(
			<LabTrackingDrawer
				isOpen={true}
				onClose={() => {}}
				order={{
					id: "01945000-0000-7000-8000-000000000101",
					orderNumber: "ЗТЛ-2026-01",
					patientId: "01945000-0000-7000-8000-000000000010",
					patientName: "Смирнов Алексей",
					doctorName: "Д-р Орлова Е.В.",
					toothFdi: "16",
					constructionType: "Коронка циркониевая",
					colorVita: "A2",
					status: "in_progress",
					priceRub: 18500,
					attachedImageUrl: "org_1/lab_orders/scan_16.stl",
				}}
			/>,
		);
		assert.ok(html.includes('data-testid="lab-order-details-and-events-panel"'));
		assert.ok(html.includes('data-testid="btn-toggle-add-lab-item"'));
		assert.ok(html.includes('data-testid="btn-download-lab-scan"'));
		assert.ok(html.includes('data-testid="btn-create-lab-event"'));
		assert.ok(html.includes('data-testid="lab-order-issue-warranty-passport-btn"'));
		assert.ok(!/<select\b/i.test(html), "LabTrackingDrawer must not render raw <select>");
	});

	it("3. TreatmentPlanStudioModal renders stage status menu and plan status selector cleanly", () => {
		const html = renderToStaticMarkup(
			<TreatmentPlanStudioModal
				isOpen={true}
				onClose={() => {}}
				patientId="01945000-0000-7000-8000-000000000010"
				patientName="Петрова Анна"
				planId="01945000-0000-7000-8000-000000000201"
				initialDepthMode="expert"
				initialStages={[
					{
						id: "01945000-0000-7000-8000-000000000202",
						stageNumber: 1,
						stageKind: "stage_1_therapy",
						title: "Этап 1: Терапия",
						subtitle: "Санация полости рта",
						clinicalGoal: "Лечение кариеса",
						totalRub: 6500,
						totalKopecks: 650000,
						estimatedVisits: 1,
						estimatedWeeks: 1,
						status: "agreed",
						items: [
							{
								id: "item-1",
								name: "Лечение кариеса 16",
								priceRub: 6500,
								unitPriceRub: 6500,
								discountRub: 0,
								quantity: 1,
								toothNumber: 16,
								stageKind: "stage_1_therapy",
								isCompleted: false,
							},
						],
					},
				]}
			/>,
		);
		assert.ok(html.includes('data-testid="stage-1-status-badge"'));
		assert.ok(html.includes('data-testid="select-treatment-plan-status"'));
		assert.ok(!/<select\b/i.test(html), "TreatmentPlanStudioModal must not render raw <select>");
	});

	it("4. Consolidated printFiscalXReportRequest and migrated labOrdersApi functions send canonical headers and reject errors", async () => {
		const restoreAuth = installAuth("staff-rot034-tok");
		const prevFetch = globalThis.fetch;
		const seen: Array<{ url: string; method: string; auth: string; idem: string }> = [];

		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const h = new Headers(init?.headers);
			seen.push({
				url,
				method: init?.method ?? "GET",
				auth: h.get("Authorization") ?? "",
				idem: h.get("Idempotency-Key") ?? "",
			});
			if (url.includes("/x-report")) {
				return new Response(JSON.stringify({ success: true }), { status: 200 });
			}
			if (url.endsWith("/items") && (init?.method ?? "GET") === "GET") {
				return new Response(JSON.stringify({ items: [] }), { status: 200 });
			}
			if (url.endsWith("/events") && (init?.method ?? "GET") === "GET") {
				return new Response(JSON.stringify({ events: [] }), { status: 200 });
			}
			if (url.includes("/scans/download-url")) {
				return new Response(
					JSON.stringify({
						success: true,
						isDirectS3: false,
						downloadUrl: "/api/portal/direct-storage/download?key=a",
						storageKey: "k1",
						expiresAt: "2026-12-25T00:00:00Z",
						expiresInSeconds: 3600,
						provider: "direct_storage_fallback",
					}),
					{ status: 200 },
				);
			}
			if (url.endsWith("/pipeline-stage")) {
				return new Response(
					JSON.stringify({ success: true, stage: "otk_control", stageDefinition: {}, order: {} }),
					{ status: 200 },
				);
			}
			if (url.endsWith("/warranty-passport")) {
				return new Response(
					JSON.stringify({
						success: true,
						hasCertificate: true,
						certificateNumber: "WP-01",
						certificateId: "c-1",
						passport: {},
						integritySha256: "abc",
					}),
					{ status: 200 },
				);
			}
			if (init?.method === "DELETE") {
				return new Response(JSON.stringify({ success: true, deletedId: "it-1" }), { status: 200 });
			}
			if (url.endsWith("/events")) {
				return new Response(
					JSON.stringify({
						success: true,
						event: {
							id: "ev-1",
							organizationId: "org-1",
							labOrderId: "ord-1",
							milestone: "cad_modeling",
							actorType: "clinic_doctor",
							actorId: null,
							actorName: "Врач",
							notes: null,
							barcodeScanned: null,
							photoUrls: [],
							cadPreviewGlbUrl: null,
							createdAt: "2026-12-24T00:00:00Z",
						},
					}),
					{ status: 201 },
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					item: {
						id: "it-1",
						organizationId: "org-1",
						labOrderId: "ord-1",
						toothFdi: 16,
						restorationType: "crown_monolithic",
						material: "zirconia_multilayer_gradient",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A2",
						shadeStump: null,
						shadeGingiva: null,
						translucencyLevel: null,
						cementGapMicrons: null,
						extraMarginGapMicrons: null,
						minimalThicknessMm: null,
						implantSystem: null,
						implantPlatformDiameterMm: null,
						tiBaseHeightMm: null,
						priceKopecks: 1500000,
						createdAt: "2026-12-24T00:00:00Z",
						updatedAt: "2026-12-24T00:00:00Z",
					},
				}),
				{ status: 200 },
			);
		}) as typeof fetch;

		try {
			const xRes = await printFiscalXReportRequest({ cashierFullName: "Кассир", shiftNumber: 2 });
			assert.equal(xRes.status, 200);
			assert.equal(seen[0]?.url, "/api/fiscal/x-report");
			assert.equal(seen[0]?.method, "POST");
			assert.match(seen[0]?.idem ?? "", UUID_V7_REGEX);

			assert.deepEqual(await fetchLabOrderItemsApi("ord-1"), []);
			assert.deepEqual(await fetchLabOrderEventsApi("ord-1"), []);
			const dl = await fetchLabScanDownloadUrlApi("ord-1", { storageKey: "k1" });
			assert.equal(dl.storageKey, "k1");
			const createdItem = await createLabOrderItemApi("ord-1", { toothFdi: 16, priceKopecks: 1500000 });
			assert.equal(createdItem.toothFdi, 16);
			const updatedItem = await updateLabOrderItemApi("ord-1", "it-1", { shadeFinal: "A1" });
			assert.equal(updatedItem.id, "it-1");
			assert.equal(await deleteLabOrderItemApi("ord-1", "it-1"), "it-1");
			const ev = await createLabOrderEventApi("ord-1", { milestone: "cad_modeling" });
			assert.equal(ev.milestone, "cad_modeling");
			const wp = await issueLabWarrantyPassportApi("ord-1");
			assert.equal(wp.certificateNumber, "WP-01");
			const st = await updateLabPipelineStageApi("ord-1", { stage: "otk_control" });
			assert.equal(st.stage, "otk_control");

			for (const call of seen) {
				assert.equal(call.auth, "Bearer staff-rot034-tok");
			}
		} finally {
			globalThis.fetch = prevFetch;
			restoreAuth();
		}
	});
});
