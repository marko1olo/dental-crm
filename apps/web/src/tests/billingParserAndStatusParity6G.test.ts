/**
 * apps/web/src/tests/billingParserAndStatusParity6G.test.ts
 *
 * 6G Behavioral SUT Tests:
 * 1. billingEventItemParser:
 *    - Exact integer `priceKopecks` takes priority over float `unitPriceRub`/`priceRub`/`price` and blank `""`.
 *    - Blank `unitPriceRub: ""` falls through to populated `priceRub` instead of zeroing.
 *    - Missing service code returns honest `""` (never phantom extraction code `"A16.07.001"`),
 *      preventing surgical BOM misclassification in `getServiceBomMaterials`.
 *    - `discountPercent` clamps to [0, 100] and negative `discountRub`/`unitPriceRub`/`priceKopecks`
 *      clamp to 0 without inflating line totals.
 * 2. PC vs Mobile `completed` status parity:
 *    - `getNormalizedAppointmentStatusLabel` (PC) and `getStatusTheme` (Mobile) agree 1:1
 *      on production `workspaceUiLabels.appointmentLabels` (`"Готово"` -> `"Ожидает оплаты"`),
 *      on missing/whitespace labels, and on custom labels (`"Завершён"`, `"Оплачен"`).
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	parseBillingServicesList,
	parseSingleBillingItem,
} from "../components/visit/billing/billingEventItemParser";
import { getServiceBomMaterials } from "../components/visit/chairsideBomMaterials";
import { getNormalizedAppointmentStatusLabel } from "../components/schedule/appointmentCard/statusHelpers";
import { getStatusTheme } from "../components/schedule/mobile/scheduleMobileAgendaTypes";
import { clientLogger } from "../services/logging/clientLogger";
import { appointmentLabels as prodAppointmentLabels } from "../workspaceUiLabels";

describe("6G: Billing Event Item Parser (priceKopecks priority, no phantom code, discount clamps)", () => {
	beforeEach(() => {
		clientLogger.clearLogs();
	});

	afterEach(() => {
		clientLogger.clearLogs();
	});

	it("prioritizes exact integer priceKopecks over float ruble fields and blank strings", () => {
		const list = parseBillingServicesList([
			{
				id: "kop-1",
				title: "Коронка циркониевая",
				unitPriceRub: "",
				priceRub: 12345.67,
				priceKopecks: 1850050,
				quantity: 1,
			},
			{
				id: "kop-2",
				title: "Профгигиена",
				unitPriceRub: 4999.99,
				priceKopecks: 500000,
				quantity: 2,
			},
			{
				id: "blank-fallback",
				title: "Осмотр",
				unitPriceRub: "   ",
				priceRub: "2 500,50",
				quantity: 1,
			},
		]);

		assert.equal(list[0]?.unitPriceRub, 18500.5);
		assert.equal(list[1]?.unitPriceRub, 5000);
		assert.equal(list[2]?.unitPriceRub, 2500.5);

		const single = parseSingleBillingItem({
			id: "single-kop",
			title: "Снимок",
			unitPriceRub: "",
			priceRub: 999.99,
			basePriceRub: 888,
			priceKopecks: 120025,
		});
		assert.equal(single.unitPriceRub, 1200.25);

		const singleBlankFallback = parseSingleBillingItem({
			id: "single-blank",
			title: "Консультация",
			unitPriceRub: "",
			priceRub: "",
			basePriceRub: 1500,
		});
		assert.equal(singleBlankFallback.unitPriceRub, 1500);

		// Explicit free/warranty item with priceKopecks: 0 must NOT fall back to ruble fields
		const [freeListItem] = parseBillingServicesList([
			{ id: "free-list", title: "Гарантийный осмотр", priceKopecks: 0, unitPriceRub: 5000, priceRub: 3000 },
		]);
		assert.equal(freeListItem?.unitPriceRub, 0);

		const freeSingleItem = parseSingleBillingItem({
			id: "free-single",
			title: "Гарантийная коррекция",
			priceKopecks: 0,
			unitPriceRub: 4500,
			priceRub: 2500,
			basePriceRub: 2000,
		});
		assert.equal(freeSingleItem.unitPriceRub, 0);
	});

	it("emits honest empty code804n when code is absent instead of phantom tooth extraction A16.07.001", () => {
		const [listItem] = parseBillingServicesList([
			{ id: "no-code-1", title: "Первичный осмотр терапевта", priceKopecks: 150000 },
		]);
		assert.ok(listItem);
		assert.equal(listItem.code804n, "");
		assert.notEqual(listItem.code804n, "A16.07.001");

		const singleItem = parseSingleBillingItem({
			id: "no-code-2",
			title: "Повторная консультация",
			priceKopecks: 100000,
		});
		assert.equal(singleItem.code804n, "");
		assert.notEqual(singleItem.code804n, "A16.07.001");

		// Regression proof: uncoded consultation must NOT trigger extraction surgical BOM (hemostatic sponge/sutures)
		const bom = getServiceBomMaterials(singleItem.code804n, singleItem.title, 1);
		assert.equal(
			bom.some((m) => m.name.toLowerCase().includes("гемостатич") || m.name.toLowerCase().includes("шовн")),
			false,
			"Uncoded consultation must never receive tooth-extraction surgical BOM materials",
		);
	});

	it("clamps discountPercent to [0, 100] and prevents negative prices/discounts from inflating totals", () => {
		const [overDiscount, negativeDiscount, negativePrice] = parseBillingServicesList([
			{
				id: "disc-over",
				title: "Пломба",
				priceKopecks: 500000,
				discountPercent: 175,
				discountRub: 1000,
			},
			{
				id: "disc-neg",
				title: "Анестезия",
				priceKopecks: 120000,
				discountPercent: -35,
				discountRub: -500,
			},
			{
				id: "price-neg",
				title: "Позиция с битой ценой",
				priceKopecks: -99000,
				discountPercent: 10,
			},
		]);

		assert.ok(overDiscount && negativeDiscount && negativePrice);
		assert.equal(overDiscount.discountPercent, 100);
		assert.equal(negativeDiscount.discountPercent, 0);
		assert.equal(negativeDiscount.discountRub, 0);
		assert.equal(negativeDiscount.unitPriceRub - (negativeDiscount.discountRub ?? 0), 1200);
		assert.equal(negativePrice.unitPriceRub, 0);

		const singleNeg = parseSingleBillingItem({
			id: "single-neg",
			title: "Гигиена",
			unitPriceRub: -3000,
			discountPercent: 250,
			discountRub: -900,
		});
		assert.equal(singleNeg.unitPriceRub, 0);
		assert.equal(singleNeg.discountPercent, 100);
		assert.equal(singleNeg.discountRub, 0);

		// Multi-quantity derived discountPercent uses line total (price * quantity)
		const multiQty = parseSingleBillingItem({
			id: "multi-qty",
			title: "Рентген прицельный",
			priceKopecks: 100000, // 1000 RUB * 2 = 2000 RUB
			quantity: 2,
			discountRub: 200, // 10% of 2000 RUB
		});
		assert.equal(multiQty.discountPercent, 10);

		assert.ok(
			clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("billingEventItemParser")),
			"Clamped invalid/negative billing fields must be logged",
		);
	});
});

describe("6G: Schedule Status Label Parity (PC statusHelpers vs Mobile getStatusTheme)", () => {
	it("matches PC and Mobile labels 1:1 for completed status with production labels ('Готово' -> 'Ожидает оплаты')", () => {
		const pcLabel = getNormalizedAppointmentStatusLabel("completed", prodAppointmentLabels);
		const mobileTheme = getStatusTheme("completed", prodAppointmentLabels);

		assert.equal(pcLabel, "Ожидает оплаты");
		assert.equal(mobileTheme.label, "Ожидает оплаты");
		assert.equal(mobileTheme.label, pcLabel);
	});

	it("honors explicit custom completed labels identically on both PC and Mobile", () => {
		const customPaid = { completed: "Оплачен" };
		assert.equal(getNormalizedAppointmentStatusLabel("completed", customPaid), "Оплачен");
		assert.equal(getStatusTheme("completed", customPaid).label, "Оплачен");

		const customDone = { completed: "Завершён" };
		assert.equal(getNormalizedAppointmentStatusLabel("completed", customDone), "Завершён");
		assert.equal(getStatusTheme("completed", customDone).label, "Завершён");
	});

	it("falls back identically to 'Ожидает оплаты' when completed label is missing or whitespace", () => {
		assert.equal(getNormalizedAppointmentStatusLabel("completed", {}), "Ожидает оплаты");
		assert.equal(getStatusTheme("completed", {}).label, "Ожидает оплаты");

		assert.equal(getNormalizedAppointmentStatusLabel("completed", { completed: "   " }), "Ожидает оплаты");
		assert.equal(getStatusTheme("completed", { completed: "   " }).label, "Ожидает оплаты");
	});
});
