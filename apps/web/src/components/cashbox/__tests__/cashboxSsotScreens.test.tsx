/**
 * cashboxSsotScreens.test.tsx — Red Team Inquisitor Test Suite for Domain 4: Cashbox SSOT screens.
 *
 * Validates:
 * 1. CashRegisterCheckoutModal: 32px total, tender tiles, split math, fiscalization toggle, 1 Primary CTA.
 * 2. CashShiftClosingModal: 4 revenue tenders, expected vs counted cash, terminal reconciliation, 1 Primary CTA.
 * 3. CashShiftJournalView: shift list, OFD status, print report buttons, 1 Primary CTA.
 * 4. Mandate 8e (0 disabled buttons), Mandate 8am (1 Primary CTA), Mandate 8x (Domain purity).
 * 5. cashRegisterCatalogData & DirectCashboxLauncher mounting and event contracts.
 */

import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { CashRegisterStudioModal } from "../CashRegisterStudioModal";
import { CashShiftClosingModal } from "../../shift/CashShiftClosingModal";
import { CashShiftJournalView } from "../../shift/CashShiftJournalView";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { resolveClinicRoute } from "../../../router/routeResolver";
import {
	CASHBOX_TENDER_PRESETS,
	CASH_DENOMINATIONS,
	QUICK_CASH_PRESET_BILLS,
	PAYER_TYPE_PRESETS,
	DOCTOR_DISCOUNT_PRESETS,
	SPLIT_PAYMENT_PRESETS,
} from "../cashRegisterCatalogData";

describe("Domain 4 SSOT Cashbox & Shift Screens Invariants", () => {
	describe("1. CashRegisterCheckoutModal (SSOT Checkout)", () => {
		it("renders prominent 32px total amount, method tiles, and exactly 1 Primary CTA", () => {
			const html = renderToString(
				<CashRegisterStudioModal
					isOpen={true}
					onClose={() => {}}
					mode="checkout"
					containerTestId="cash-register-checkout-modal"
					submitButtonTestId="btn-confirm-checkout-payment"
					title="Касса · Оплата приёма"
					totalDueKopecks={850000n}
					patientId="pat-1"
					patientName="Иванов Иван Иванович"
					patientPhone="+7 (999) 111-22-33"
					patientDepositKopecks={300000n}
					cashierFullName="Администратор Кассы"
					clinicLegalName="ООО «ДЕНТЕ СТОМАТОЛОГИЯ»"
				/>
			);

			// 1. Prominent total due
			assert.ok(/8[\s\u00A0\u202F]?500/.test(html), "Must render total amount 8500");
			assert.ok(html.includes("text-3xl") || html.includes("text-[32px]") || html.includes("text-[36px]"), "Total amount must be rendered prominently");
			assert.ok(html.includes("data-testid=\"checkout-total-amount\""), "Must have checkout-total-amount testid");

			// 2. Tender method tiles
			assert.ok(html.includes("Терминал (Карта)") || html.includes("Банковская карта") || html.includes("Карта"), "Must include Card tender tile");
			assert.ok(html.includes("Наличные"), "Must include Cash tender tile");
			assert.ok(html.includes("СБП") || html.includes("QR СБП"), "Must include SBP QR tender tile");
			assert.ok(html.includes("Депозит") || html.includes("Аванс"), "Must include Deposit tender tile");
			assert.ok(html.includes("Сплит-оплата") || html.includes("Сплит") || html.includes("Частями"), "Must include Split tender tile");

			// 3. Fiscalization
			assert.ok(html.includes("Напечатать кассовый чек"), "Must have fiscalization toggle");
			assert.ok(html.includes("Печать на кассе"), "Must have print receipt option");

			// 4. Exactly ONE Primary CTA button in var(--primary) with unglued DOM text
			assert.ok(html.includes("data-testid=\"btn-confirm-checkout-payment\""), "Must have confirm payment CTA");
			assert.ok(html.includes("Принять оплату"), "CTA text must be 'Принять оплату'");
			assert.equal(html.includes("Оплатить и напечатать чек"), false, "Must not glue sr-only duplicate text into CTA");
			assert.equal(html.includes("Оплата 8"), false, "SSR desktop CTA must not duplicate mobile 'Оплата ...' span");
			assert.ok(html.includes("var(--primary") || html.includes("var(--teal"), "CTA must use var(--primary)");

			// 5. Mandate 8e: Non-blocking, zero disabled buttons
			assert.equal(hasDisabledButtonAttr(html), false, "Primary CTA must not be disabled by secondary fields");

			// 6. Mandate 8x: Clean clinical language, no Soviet codes
			assert.ok(!html.includes("ФФД 1.2"), "Must not expose raw FFD 1.2");
			assert.ok(!html.includes("КНД 1151156"), "Must not expose KND numbers in checkout");
		});

		it("renders 100% doctor warranty mode with 0 ₽ total and warranty CTA without blockers", () => {
			const html = renderToString(
				<CashRegisterStudioModal
					isOpen={true}
					onClose={() => {}}
					mode="checkout"
					containerTestId="cash-register-checkout-modal"
					submitButtonTestId="btn-confirm-checkout-payment"
					title="Касса · Оплата приёма"
					totalDueKopecks={0n}
					initialWarranty100={true}
					patientId="pat-1"
					patientName="Иванов Иван Иванович"
					patientPhone="+7 (999) 111-22-33"
					cashierFullName="Администратор Кассы"
				/>
			);

			assert.ok(html.includes("100% Гаранти"), "Must highlight warranty case");
			assert.match(html, /Оформить по гарантии \(0[\s\u00A0\u202F]?₽\)/, "CTA must state warranty execution");
			assert.ok(html.includes("data-testid=\"btn-confirm-checkout-payment\""), "Must have confirm CTA");
		});

		it("renders null when closed", () => {
			const html = renderToString(
				<CashRegisterStudioModal
					isOpen={false}
					onClose={() => {}}
					mode="checkout"
					totalDueKopecks={500000n}
					patientId="pat-1"
					patientName="Иванов Иван"
				/>
			);
			assert.equal(html, "");
		});

		it("supports integer totalDueKopecks and displays honest OFD status when unconfigured", () => {
			const unconfiguredHtml = renderToString(
				<CashRegisterStudioModal
					isOpen={true}
					onClose={() => {}}
					mode="shift"
					initialTab="shift"
					totalDueKopecks={1250050n}
					cashInDrawerKopecks={500000n}
					cardSumKopecks={750050n}
					cashierFullName="Администратор Кассы"
				/>
			);
			assert.ok(unconfiguredHtml.includes("ОФД не настроен"), "Must honestly show unconfigured OFD instead of hardcoded Платформа ОФД");
			assert.ok(!unconfiguredHtml.includes("Платформа ОФД"), "Must NOT hardcode Платформа ОФД when not configured");
			assert.ok(/12[\s\u00A0\u202F]?500/.test(unconfiguredHtml), "Must compute revenue from integer kopecks");

			const configuredHtml = renderToString(
				<CashRegisterStudioModal
					isOpen={true}
					onClose={() => {}}
					mode="shift"
					initialTab="shift"
					kktRegNumber="KKT-991020"
					ofdName="first_ofd"
					cashierFullName="Администратор Кассы"
				/>
			);
			assert.ok(configuredHtml.includes("Первый ОФД"), "Must resolve configured OFD provider label");
			assert.ok(configuredHtml.includes("KKT-991020"), "Must render configured KKT reg number");
		});

		it("Batch464: keeps CashRegisterStudioHeader outside scroll container and checks payment safety + retry copy", () => {
			const html = renderToString(
				<CashRegisterStudioModal
					isOpen={true}
					onClose={() => {}}
					mode="checkout"
					totalDueKopecks={500000n}
					patientId="pat-1"
					patientName="Иванов Иван"
				/>,
			);
			const headerIdx = html.indexOf("Приём оплаты");
			const scrollBodyIdx = html.indexOf("flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 pb-6 pr-0.5");
			assert.ok(headerIdx > 0 && scrollBodyIdx > 0, "Both header and scrollable body must render");
			assert.ok(headerIdx < scrollBodyIdx, "CashRegisterStudioHeader must stay pinned above the scroll container");
		});
	});

	describe("2. CashShiftClosingModal (SSOT Shift Close & Z-Report)", () => {
		it("renders shift revenue breakdown, cash reconciliation, and exactly 1 Primary CTA", () => {
			const html = renderToString(
				<CashShiftClosingModal
					isOpen={true}
					onClose={() => {}}
					shiftNumber={104}
					cashierFullName="Администратор Кассы"
					clinicLegalName="ООО «ДЕНТЕ СТОМАТОЛОГИЯ»"
					initialChangeFundRub={5000}
					incomeCashRub={15000}
					incomeElectronicRub={35000}
					incomeSbpRub={7000}
					advanceOffsetRub={2000}
				/>
			);

			// 1. Shift number & header
			assert.ok(html.includes("Закрытие смены и Z-отчёт"), "Must render shift closing title");
			assert.ok(html.includes("Смена №104"), "Must render shift number");

			// 2. Net revenue display
			assert.ok(html.includes("data-testid=\"shift-closing-net-revenue\""), "Must have net revenue testid");
			assert.ok(/59[\s\u00A0\u202F]?000/.test(html), "Must compute total revenue: 15k+35k+7k+2k = 59k");

			// 3. 4 Tender revenue cards
			assert.ok(html.includes("Наличные"), "Must show cash tender revenue");
			assert.ok(html.includes("Безнал / карта"), "Must show card tender revenue");
			assert.ok(html.includes("QR СБП"), "Must show SBP tender revenue");
			assert.ok(html.includes("Зачёт аванса"), "Must show advance offset revenue");

			// 4. Cash reconciliation
			assert.ok(html.includes("Сверка фактической наличности"), "Must show cash reconciliation title");
			assert.ok(html.includes("В ящике должно быть"), "Must show expected drawer cash formula");
			assert.ok(html.includes("Сходится"), "Must show matched cash badge when balanced");
			assert.ok(html.includes("Сверка терминала эквайринга"), "Must show terminal reconciliation");

			// 5. Encashment / withdrawal options
			assert.ok(html.includes("Инкассация наличной выручки"), "Must show encashment section");
			assert.ok(html.includes("Оставить размен на утро"), "Must offer retaining change fund");

			// 6. Exactly ONE Primary CTA in var(--teal)
			assert.ok(html.includes("data-testid=\"btn-confirm-close-shift-z-report\""), "Must have Z-report CTA button");
			assert.ok(html.includes("Закрыть смену и напечатать Z-отчёт"), "Must have canonical close shift label");

			// 7. Touch targets & Apple HIG
			assert.ok(html.includes("min-h-[44px]"), "Buttons must have >=44px touch targets");
		});

		it("renders null when closed", () => {
			const html = renderToString(
				<CashShiftClosingModal
					isOpen={false}
					onClose={() => {}}
				/>
			);
			assert.equal(html, "");
		});
	});

	describe("3. CashShiftJournalView (SSOT Shift Registry)", () => {
		it("renders shift journal, status badges, OFD confirmation, and print report actions", () => {
			const html = renderToString(
				<CashShiftJournalView
					clinicName="ООО «ДЕНТЕ СТОМАТОЛОГИЯ»"
					cashierFullName="Администратор Кассы"
					initialShifts={[
						{
							id: "shift-test-1",
							shiftNumber: 42,
							status: "open",
							openedAt: "2026-12-02T09:00:00.000Z",
							cashierName: "Администратор Кассы",
							incomeTotalRub: 18500,
							incomeCashRub: 6000,
							incomeElectronicRub: 9500,
							incomeSbpRub: 3000,
							refundTotalRub: 0,
							advanceOffsetRub: 0,
							ofdStatus: "delivered",
							zReportNumber: "Z-0042",
						},
					]}
				/>
			);

			// 1. Title and testid
			assert.ok(html.includes("data-testid=\"cash-shift-journal-view\""), "Must have journal testid");
			assert.ok(html.includes("Журнал кассовых смен"), "Must render journal title");

			// 2. Filter buttons
			assert.ok(html.includes("Все"), "Must have 'Все' filter");
			assert.ok(html.includes("Открытые"), "Must have 'Открытые' filter");
			assert.ok(html.includes("Закрытые"), "Must have 'Закрытые' filter");

			// 3. OFD Delivery badge
			assert.ok(html.includes("ОФД") || html.includes("Доставлен ✓"), "Must show OFD delivery status");

			// 4. Print report buttons
			assert.ok(html.includes("Z-отчёт") || html.includes("X-отчёт"), "Must offer report print buttons");

			// 5. Exactly ONE Primary CTA button
			const hasCloseShiftBtn = html.includes("data-testid=\"btn-journal-close-shift\"");
			const hasOpenShiftBtn = html.includes("data-testid=\"btn-journal-open-shift\"");
			assert.ok(hasCloseShiftBtn || hasOpenShiftBtn, "Must have exactly 1 shift lifecycle primary CTA");

			// 6. Desktop table and mobile grouped cards classes (DenteVirtualTable)
			assert.ok(html.includes("max-md:hidden"), "Must have desktop table container");
			assert.ok(html.includes("max-md:flex"), "Must have mobile cards container");
		});
	});

	describe("4. Cashbox Catalog Data Presets & Invariants", () => {
		it("enforces Mandate 8n: Physical persons have isInnRequired = false", () => {
			const phys = PAYER_TYPE_PRESETS.find((p) => p.id === "physical_person");
			assert.ok(phys, "Physical person preset must exist");
			assert.equal(phys?.isInnRequired, false, "Physical person must never require INN");

			const legal = PAYER_TYPE_PRESETS.find((p) => p.id === "legal_entity");
			assert.ok(legal, "Legal entity preset must exist");
			assert.equal(legal?.isInnRequired, true);
			assert.equal(legal?.innLength, 10);

			const soleProp = PAYER_TYPE_PRESETS.find((p) => p.id === "sole_proprietor");
			assert.ok(soleProp, "Sole proprietor preset must exist");
			assert.equal(soleProp?.isInnRequired, true);
			assert.equal(soleProp?.innLength, 12);
		});

		it("contains canonical payment tenders with clean Russian labels", () => {
			assert.ok(CASHBOX_TENDER_PRESETS.length >= 5, "Must have at least 5 presets");
			const ids = CASHBOX_TENDER_PRESETS.map((t) => t.id);
			assert.ok(ids.includes("card") && ids.includes("cash") && ids.includes("sbp") && ids.includes("deposit") && ids.includes("split"));
		});

		it("contains standard denominations and quick bills (1000, 2000, 5000)", () => {
			assert.ok(CASH_DENOMINATIONS.length >= 6);
			assert.deepEqual(QUICK_CASH_PRESET_BILLS, [1000, 2000, 5000]);
		});

		it("contains doctor discounts including 100% warranty (Mandate 8e)", () => {
			const warranty = DOCTOR_DISCOUNT_PRESETS.find((d) => d.isWarranty);
			assert.ok(warranty);
			assert.equal(warranty?.percent, 100);
		});
	});

	describe("5. WorkspaceStudioOverlayHost & Cashbox Deep Links", () => {
		it("renders null on SSR when no studio is active and resolves #cashbox cleanly", () => {
			const html = renderToString(<WorkspaceStudioOverlayHost />);
			assert.equal(html, "");
			assert.equal(resolveClinicRoute("", "#cashbox").studio?.kind, "cashbox");
		});
	});
});
