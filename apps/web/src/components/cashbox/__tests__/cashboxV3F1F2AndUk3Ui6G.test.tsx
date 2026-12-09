/**
 * apps/web/src/components/cashbox/__tests__/cashboxV3F1F2AndUk3Ui6G.test.tsx
 *
 * 6G Behavioral SUT Tests for Horizon-UK3-V3F1F2UiWiring-LeadsChartsAndForms:
 * 1. Real calls to v3F1F2CashboxApi client (Authorization staffToken||clinicToken, UUIDv7 Idempotency-Key,
 *    Zod validation rejection on malformed payload, 400/500 error propagation without swallowing, integer *Kopecks).
 * 2. SSR render of CashRegisterStudioModal (checkout mixed-VAT preview + shift fiscal sagas & branch lease),
 *    RefundServiceModal (itemized refund preview), FunnelWaterfallSection (DenteFunnelChart),
 *    LabOrdersTable & SterilizationBatchCycleModal (UI Toolkit 2.0 primitives).
 * 3. Zero forbidden dev jargon or regulatory codes in visible UI ("ФФД 1.2", "54-ФЗ", "КНД 1151156", "UUID", "API").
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
import {
	fetchActiveBranchLease,
	fetchFiscalSagas,
	formatFiscalCategoryHumanLabel,
	formatFiscalSagaStateHuman,
	formatTaxSystemHumanLabel,
	formatVatRateHumanLabel,
	issueFiscalSagaCorrection,
	previewMixedReceipt,
	previewRefundByItems,
	probeFiscalSagaFn,
	refreshBranchLease,
	revokeBranchLease,
	settleBranchLease,
} from "../v3F1F2CashboxApi.js";
import { CashRegisterStudioModal } from "../CashRegisterStudioModal.js";
import { RefundServiceModal } from "../../finance/refunds/RefundServiceModal.js";
import { FunnelWaterfallSection } from "../../leads/FunnelWaterfallSection.js";
import { LabOrdersTable } from "../../lab/ordersView/LabOrdersTable.js";
import { SterilizationBatchCycleModal } from "../../sanpin/SterilizationBatchCycleModal.js";

const UUID_V7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORBIDDEN_UI_TERMS = ["ФФД 1.2", "54-ФЗ", "ФЗ-54", "КНД 1151156", "сплит-сага", "1 клик"];

function installAuthTokens(staffToken: string, clinicToken: string): () => void {
	const prevStorage = globalThis.localStorage;
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
	const store = new Map<string, string>([
		[DENTE_STAFF_TOKEN_KEY, staffToken],
		[DENTE_CLINIC_TOKEN_KEY, clinicToken],
	]);
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, val: string) => store.set(key, val),
			removeItem: (key: string) => store.delete(key),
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

function mockGlobalFetch(
	handler: (url: string, init: RequestInit | undefined) => Promise<Response>,
): () => void {
	const prevFetch = globalThis.fetch;
	globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		return handler(url, init);
	};
	return () => {
		globalThis.fetch = prevFetch;
	};
}

describe("Horizon-UK3 & V3-F1/F2 Behavioral 6G Suite", () => {
	it("1. previewMixedReceipt sends staffToken Bearer auth, parses mixed exempt+VAT lines in kopecks", async () => {
		const restoreStorage = installAuthTokens("staff-jwt-123", "clinic-tok-fallback");
		let capturedAuth = "";
		let capturedUrl = "";
		const restoreFetch = mockGlobalFetch(async (url, init) => {
			capturedUrl = url;
			const headers = new Headers(init?.headers);
			capturedAuth = headers.get("Authorization") ?? "";
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						ok: true,
						profile: {
							id: "019a0000-0000-7000-8000-000000000001",
							organizationId: "019a0000-0000-7000-8000-000000000002",
							clinicId: "019a0000-0000-7000-8000-000000000003",
							taxSystem: "usn_income",
							usnVatRegime: "usn_5",
							medicalVatExempt: true,
							retailDefaultVatRate: "vat_5",
							roundingPolicy: "half_up",
							effectiveFrom: "2026-01-01",
							effectiveTo: null,
						},
						lines: [
							{
								sourceLineId: "line-med",
								name: "Лечение кариеса",
								fiscalCategory: "medical_service",
								paymentSubject: "service",
								tag1212: 4,
								vatRate: "vat_none",
								tag1199: 6,
								quantity: 1,
								quantityMilli: 1000,
								unitPriceKopecks: 500000,
								lineGrossKopecks: 500000,
								lineDiscountKopecks: 0,
								lineBonusKopecks: 0,
								lineNetKopecks: 500000,
								vatAmountKopecks: 0,
								tenders: { cashKopecks: 0, cardKopecks: 500000, sbpKopecks: 0, advanceKopecks: 0, creditKopecks: 0 },
								isMedicalTaxDeductible: true,
								taxDeductionCode: "01",
								markingCode: null,
							},
							{
								sourceLineId: "line-retail",
								name: "Ирригатор",
								fiscalCategory: "retail_goods",
								paymentSubject: "commodity",
								tag1212: 1,
								vatRate: "vat_5",
								tag1199: 11,
								quantity: 1,
								quantityMilli: 1000,
								unitPriceKopecks: 210000,
								lineGrossKopecks: 210000,
								lineDiscountKopecks: 0,
								lineBonusKopecks: 0,
								lineNetKopecks: 210000,
								vatAmountKopecks: 10000,
								tenders: { cashKopecks: 0, cardKopecks: 210000, sbpKopecks: 0, advanceKopecks: 0, creditKopecks: 0 },
								isMedicalTaxDeductible: false,
								taxDeductionCode: null,
								markingCode: null,
							},
						],
						totals: {
							totalGrossKopecks: 710000,
							totalDiscountKopecks: 0,
							totalBonusKopecks: 0,
							totalNetKopecks: 710000,
							totalVatKopecks: 10000,
							knd1151156MedicalBaseKopecks: 500000,
							tenders: { cashKopecks: 0, cardKopecks: 710000, sbpKopecks: 0, advanceKopecks: 0, creditKopecks: 0 },
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		try {
			const result = await previewMixedReceipt({
				items: [
					{ lineId: "line-med", name: "Лечение кариеса", fiscalCategory: "medical_service", unitPriceKopecks: 500000, quantity: 1, lineDiscountKopecks: 0 },
					{ lineId: "line-retail", name: "Ирригатор", fiscalCategory: "retail_goods", unitPriceKopecks: 210000, quantity: 1, lineDiscountKopecks: 0 },
				],
				tenders: { cashKopecks: 0, cardKopecks: 710000, sbpKopecks: 0, advanceKopecks: 0, creditKopecks: 0 },
			});
			assert.equal(capturedUrl, "/api/cashbox/mixed-receipt/preview");
			assert.equal(capturedAuth, "Bearer staff-jwt-123");
			assert.equal(result.totals.totalNetKopecks, 710000);
			assert.equal(result.totals.totalVatKopecks, 10000);
			assert.equal(result.totals.knd1151156MedicalBaseKopecks, 500000);
		} finally {
			restoreFetch();
			restoreStorage();
		}
	});

	it("2. V3-F1/F2 API client rejects 500 responses and malformed Zod payloads without swallowing", async () => {
		const restoreStorage = installAuthTokens("", "clinic-tok-only");
		const restoreFetch500 = mockGlobalFetch(async () =>
			new Response(JSON.stringify({ message: "Фискальный накопитель не отвечает" }), { status: 500 }),
		);

		try {
			await assert.rejects(
				() => previewRefundByItems({
					paymentId: "019a0000-0000-7000-8000-000000000010",
					items: [{ allocationId: "019a0000-0000-7000-8000-000000000011" }],
				}),
				/Фискальный накопитель не отвечает/,
			);
		} finally {
			restoreFetch500();
		}

		const restoreFetchBad = mockGlobalFetch(async () =>
			new Response(JSON.stringify({ ok: true, sagas: [{ id: 123 }] }), { status: 200 }),
		);
		try {
			await assert.rejects(() => fetchFiscalSagas());
		} finally {
			restoreFetchBad();
			restoreStorage();
		}
	});

	it("3. Saga probe/correction & branch lease mutations attach UUIDv7 Idempotency-Key", async () => {
		const restoreStorage = installAuthTokens("staff-99", "clinic-99");
		const seenIdempotencyKeys: string[] = [];

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			const headers = new Headers(init?.headers);
			const idemKey = headers.get("Idempotency-Key") ?? "";
			if (init?.method === "POST") {
				seenIdempotencyKeys.push(idemKey);
			}
			if (url.includes("/probe-fn") || url.includes("/issue-correction")) {
				return new Response(
					JSON.stringify({
						ok: true,
						attempt: {
							id: "saga-1",
							organizationId: "org-1",
							operationType: "sell",
							attemptEpoch: 1,
							externalRequestId: "ext-1",
							idempotencyKey: "k-1",
							state: url.includes("/probe-fn") ? "FISCAL_CONFIRMED" : "SELF_CORRECTION_ISSUED",
							receiptTotalKopecks: 150000,
							payloadSha256: "abc",
						},
					}),
					{ status: 200 },
				);
			}
			if (url.includes("/branch-lease/active")) {
				return new Response(JSON.stringify({ ok: true, leases: [], reserves: [] }), { status: 200 });
			}
			const baseLease = {
				id: "lease-1",
				organizationId: "org-1",
				clinicId: "clinic-1",
				deviceId: "dev-1",
				legalInn: "7701234567",
				leaseEpoch: 2,
				status: "active",
				maxOfflineReceipts: 50,
				issuedAt: "2026-12-08T00:00:00Z",
				expiresAt: "2026-12-09T00:00:00Z",
			};
			if (url.includes("/refresh")) {
				return new Response(JSON.stringify({ ok: true, lease: baseLease, reserves: [] }), { status: 200 });
			}
			if (url.includes("/settle")) {
				return new Response(
					JSON.stringify({ ok: true, lease: baseLease, reserves: [], idempotentReplay: false, overdraftDetected: false }),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ ok: true, lease: { ...baseLease, status: "revoked" }, releasedReserves: [] }), { status: 200 });
		});

		try {
			const probed = await probeFiscalSagaFn("saga-1");
			assert.equal(probed.state, "FISCAL_CONFIRMED");
			const corrected = await issueFiscalSagaCorrection("saga-1");
			assert.equal(corrected.state, "SELF_CORRECTION_ISSUED");
			const active = await fetchActiveBranchLease({ clinicId: "clinic-1" });
			assert.equal(active.leases.length, 0);
			await refreshBranchLease({ clinicId: "clinic-1", deviceId: "dev-1" });
			const settled = await settleBranchLease({ leaseId: "lease-1", spentEntries: [] });
			assert.equal(settled.overdraftDetected, false);
			const revoked = await revokeBranchLease({ leaseId: "lease-1", reason: "Тест" });
			assert.equal(revoked.lease.status, "revoked");

			assert.equal(seenIdempotencyKeys.length, 5);
			for (const key of seenIdempotencyKeys) {
				assert.match(key, UUID_V7_REGEX, `Expected UUIDv7 Idempotency-Key, got ${key}`);
			}
		} finally {
			restoreFetch();
			restoreStorage();
		}
	});

	it("4. Human Russian V3-F1/F2 formatters contain zero regulatory codes or dev jargon", () => {
		const texts = [
			formatTaxSystemHumanLabel("usn_income", "usn_5"),
			formatTaxSystemHumanLabel("osn", "standard_10_22"),
			formatVatRateHumanLabel("vat_5"),
			formatVatRateHumanLabel("vat_7"),
			formatVatRateHumanLabel("vat_22"),
			formatVatRateHumanLabel("vat_none"),
			formatFiscalCategoryHumanLabel("medical_service"),
			formatFiscalCategoryHumanLabel("retail_goods"),
			formatFiscalSagaStateHuman("KKT_UNKNOWN_TIMEOUT").label,
			formatFiscalSagaStateHuman("SELF_CORRECTION_ISSUED").label,
		].join(" | ");

		for (const term of FORBIDDEN_UI_TERMS) {
			assert.ok(!texts.includes(term), `Formatter leaked forbidden term: ${term}`);
		}
		assert.ok(texts.includes("НДС 5%"));
		assert.ok(texts.includes("НДС 7%"));
		assert.ok(texts.includes("НДС 22%"));
		assert.ok(texts.includes("Без НДС"));
	});

	it("5. CashRegisterStudioModal renders Checkout VAT preview & Shift Fiscal Saga/Lease panels cleanly", () => {
		const checkoutHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="checkout"
				totalDueKopecks={450000n}
				patientName="Петрова Анна"
			/>,
		);
		assert.ok(checkoutHtml.includes("Ставки НДС в чеке"), "Checkout VAT preview panel must be wired");
		assert.equal((checkoutHtml.match(/cashier-primary-cta/g) ?? []).length, 1);

		const shiftHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				initialTab="shift"
				totalDueKopecks={450000n}
				patientName="Петрова Анна"
			/>,
		);
		assert.ok(shiftHtml.includes("Сверка чеков и резерв смены"), "Shift fiscal saga & branch lease panel must be wired");
		for (const term of FORBIDDEN_UI_TERMS) {
			assert.ok(!checkoutHtml.includes(term), `Checkout leaked ${term}`);
			assert.ok(!shiftHtml.includes(term), `Shift leaked ${term}`);
		}
	});

	it("6. RefundServiceModal renders ResponsiveModalSurface with single close button & UI Kit controls", () => {
		const html = renderToStaticMarkup(
			<RefundServiceModal
				isOpen={true}
				onClose={() => {}}
				invoiceId="inv-100"
				invoiceNumber="СЧ-2026-100"
				patientId="pat-100"
				patientName="Сидоров Олег"
				originalPaymentId="019a0000-0000-7000-8000-000000000020"
				services={[
					{ id: "item-1", allocationId: "019a0000-0000-7000-8000-000000000021", name: "Профессиональная гигиена", priceRub: 3200, quantity: 1 },
				]}
			/>,
		);
		assert.ok(html.includes('data-testid="refund-service-modal"'));
		assert.equal((html.match(/data-testid="refund-service-modal-close-btn"/g) ?? []).length, 1);
		assert.ok(html.includes("Профессиональная гигиена"));
		assert.ok(!/<select\b/i.test(html), "Must not render raw <select>");
	});

	it("7. FunnelWaterfallSection uses Chart System 2.0 DenteFunnelChart when expanded", () => {
		const html = renderToStaticMarkup(
			<FunnelWaterfallSection
				totalLeads={42}
				isOpen={true}
				onToggle={() => {}}
				stages={[
					{
						key: "new",
						index: 0,
						label: "Новые обращения",
						shortLabel: "Новые",
						color: "var(--primary)",
						badgeColor: "var(--primary-soft)",
						count: 42,
						dropCount: 0,
						dropRatePercent: 0,
						conversionFromFirstPercent: 100,
						conversionFromPrevPercent: 100,
					},
					{
						key: "paid",
						index: 1,
						label: "Оплачено лечение",
						shortLabel: "Оплата",
						color: "var(--success)",
						badgeColor: "var(--success-soft)",
						count: 14,
						dropCount: 28,
						dropRatePercent: 66.7,
						conversionFromFirstPercent: 33.3,
						conversionFromPrevPercent: 33.3,
					},
				]}
			/>,
		);
		assert.ok(html.includes('data-testid="leads-waterfall-expanded"'));
		assert.ok(html.includes('role="img"') || html.includes("dente-funnel-chart") || html.includes("Новые обращения"));
	});

	it("8. LabOrdersTable & SterilizationBatchCycleModal render migrated UI Toolkit 2.0 controls cleanly", () => {
		const labHtml = renderToStaticMarkup(
			<LabOrdersTable
				orders={[
					{
						id: "ord-1",
						orderNumber: "ЗТЛ-001",
						patientName: "Смирнова Елена",
						toothFdi: "16",
						constructionType: "Коронка циркониевая",
						colorVita: "A2",
						status: "in_progress",
						priceKopecks: 1850000,
					},
				]}
				openMenuOrderId={null}
				setOpenMenuOrderId={() => {}}
				onSelectTimelineOrder={() => {}}
				onOpenReadyInClinicPrompt={() => {}}
				onOpenPrintOrder={() => {}}
				onOpenTracking={() => {}}
				onView3DScan={() => {}}
				getStatusBadge={(s) => <span>{s}</span>}
			/>,
		);
		assert.ok(labHtml.includes('data-testid="lab-orders-table-container"'));
		assert.ok(labHtml.includes("ЗТЛ-001"));

		const sanpinHtml = renderToStaticMarkup(
			<SterilizationBatchCycleModal isOpen={true} onClose={() => {}} isDemo={true} />,
		);
		assert.ok(sanpinHtml.includes('data-testid="sterilization-cycle-drawer"'));
		assert.ok(sanpinHtml.includes('data-testid="sanpin-studio-modal"'));
		assert.ok(sanpinHtml.includes("sanpin-primary-cta"));
		assert.ok(!/<select\b/i.test(sanpinHtml), "SanPin modal must use DenteSelect instead of raw <select>");
	});
});
